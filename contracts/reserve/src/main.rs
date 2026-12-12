#![no_std]
#![no_main]

use alloc::vec::Vec;
use ckb_std::{
    ckb_constants::Source, ckb_types::prelude::*, default_alloc, entry, high_level::*,
    type_id::validate_type_id,
};
use tap_policy::{Error, Flow, Result, State, TIMESTAMP};
entry!(main);
default_alloc!();
fn main() -> i8 {
    match verify() {
        Ok(()) => 0,
        Err(e) => e as i8,
    }
}
fn ck<T>(r: core::result::Result<T, ckb_std::error::SysError>) -> Result<T> {
    r.map_err(|_| Error::Encoding)
}
fn require(ok: bool, e: Error) -> Result<()> {
    if ok { Ok(()) } else { Err(e) }
}

fn verify() -> Result<()> {
    let script = ck(load_script())?;
    let args = script.args().raw_data();
    require(script.hash_type().as_slice() == [2], Error::Identity)?; // Immutable data1 deployment.
    let outputs: Vec<_> = QueryIter::new(load_cell, Source::Output).collect();
    // The same deployed binary guards deposits/state as a proxy lock, and
    // validates every creation/continuation as the unique treasury type.
    if args.len() == 32 {
        return require(
            outputs.iter().any(|cell| {
                cell.type_().to_opt().is_some_and(|t| {
                    t.code_hash() == script.code_hash()
                        && t.hash_type() == script.hash_type()
                        && t.args().raw_data().len() == 64
                        && t.calc_script_hash().as_slice() == args.as_ref()
                })
            }),
            Error::Continuity,
        );
    }
    require(args.len() == 64, Error::Identity)?;
    ck(validate_type_id(&args[32..]))?;
    let self_hash = ck(load_script_hash())?;
    let inputs: Vec<_> = QueryIter::new(load_cell, Source::Input).collect();
    let own = |cell: &ckb_std::ckb_types::packed::CellOutput| {
        cell.type_()
            .to_opt()
            .is_some_and(|t| t.calc_script_hash().as_slice() == self_hash)
    };
    let ins: Vec<usize> = inputs
        .iter()
        .enumerate()
        .filter(|(_, c)| own(c))
        .map(|(i, _)| i)
        .collect();
    let outs: Vec<usize> = outputs
        .iter()
        .enumerate()
        .filter(|(_, c)| own(c))
        .map(|(i, _)| i)
        .collect();
    require(ins.len() <= 1 && outs.len() == 1, Error::Continuity)?; // Never burn the address identity.
    // Prevent multiple treasury groups from reusing one beneficiary output.
    require(
        inputs.iter().chain(outputs.iter()).all(|c| {
            c.type_().to_opt().is_none_or(|t| {
                t.code_hash() != script.code_hash()
                    || t.hash_type() != script.hash_type()
                    || t == script
            })
        }),
        Error::Accounting,
    )?;
    let oi = outs[0];
    let output = &outputs[oi];
    let after = State::decode(&ck(load_cell_data(oi, Source::Output))?)?;
    require(
        after.policy.owner.as_slice() == &args[..32],
        Error::Identity,
    )?;
    let lock = output.lock();
    require(
        lock.code_hash() == script.code_hash()
            && lock.hash_type() == script.hash_type()
            && lock.args().raw_data().as_ref() == self_hash,
        Error::Continuity,
    )?;
    let reserve_hash = output.calc_lock_hash();
    require(
        after.policy.beneficiary.as_slice() != reserve_hash.as_slice(),
        Error::Recipient,
    )?;
    require(
        ck(load_cell_capacity(oi, Source::Output))? == after.capacity()?,
        Error::Accounting,
    )?;
    require(
        after.policy.floor >= ck(load_cell_occupied_capacity(oi, Source::Output))?,
        Error::Accounting,
    )?;
    require(
        outputs
            .iter()
            .enumerate()
            .all(|(i, c)| i == oi || c.calc_lock_hash() != reserve_hash),
        Error::Accounting,
    )?;
    if ins.is_empty() {
        require(after.policy.destroy == 0, Error::Policy)?; // v1 explicitly supports never-destroy only.
        require(after.flow == Flow::default(), Error::Identity)?;
        require(
            inputs
                .iter()
                .any(|c| c.calc_lock_hash().as_slice() == after.policy.owner),
            Error::Identity,
        )?;
        return require(
            inputs.iter().all(|c| c.calc_lock_hash() != reserve_hash),
            Error::Identity,
        );
    }
    let ii = ins[0];
    let before = State::decode(&ck(load_cell_data(ii, Source::Input))?)?;
    require(
        before.policy == after.policy && inputs[ii].lock() == lock,
        Error::Policy,
    )?;
    require(
        ck(load_cell_capacity(ii, Source::Input))? == before.capacity()?,
        Error::Accounting,
    )?;
    let since = ck(load_input_since(ii, Source::Input))?;
    require(since & 0xff00_0000_0000_0000 == TIMESTAMP, Error::Time)?;
    let now = since & 0x00ff_ffff_ffff_ffff;
    let witness = ck(load_witness_args(ii, Source::Input))?
        .input_type()
        .to_opt()
        .ok_or(Error::Witness)?
        .raw_data();
    require(witness.len() == 11, Error::Witness)?;
    let kind = witness[0];
    let steps = u16::from_le_bytes(witness[1..3].try_into().unwrap());
    let claim = u64::from_le_bytes(witness[3..11].try_into().unwrap());
    let deposits: Vec<usize> = inputs
        .iter()
        .enumerate()
        .filter(|(i, c)| *i != ii && c.calc_lock_hash() == reserve_hash)
        .map(|(i, _)| i)
        .collect();
    let next = match kind {
        1 => {
            require(
                deposits.len() == 1 && claim == 0 && steps == 0,
                Error::Deposit,
            )?;
            let d = deposits[0];
            require(
                inputs[d].type_().to_opt().is_none()
                    && ck(load_cell_data(d, Source::Input))?.is_empty(),
                Error::Deposit,
            )?;
            let header = ck(load_header(d, Source::Input))?;
            let confirmed: u64 = header.raw().timestamp().unpack();
            before.deposit(
                ck(load_cell_capacity(d, Source::Input))?,
                confirmed.checked_add(999).ok_or(Error::Time)? / 1000,
                now,
            )?
        }
        2 => {
            require(deposits.is_empty(), Error::Deposit)?;
            let next = before.accrue(now, steps)?;
            if claim == 0 { next } else { next.claim(claim)? }
        }
        3 => {
            require(
                deposits.is_empty() && steps == 0 && now >= before.flow.last_event,
                Error::Witness,
            )?;
            before.claim(claim)?
        }
        _ => return Err(Error::Witness),
    };
    require(next == after, Error::Accounting)?;
    if claim != 0 {
        for (i, c) in outputs.iter().enumerate() {
            if c.calc_lock_hash().as_slice() == after.policy.beneficiary {
                require(
                    c.type_().to_opt().is_none()
                        && ck(load_cell_data(i, Source::Output))?.is_empty(),
                    Error::Recipient,
                )?;
            }
        }
        let sum = |cells: &Vec<ckb_std::ckb_types::packed::CellOutput>| -> Result<u64> {
            cells
                .iter()
                .filter(|c| c.calc_lock_hash().as_slice() == after.policy.beneficiary)
                .try_fold(0u64, |s, c| {
                    s.checked_add(c.capacity().unpack()).ok_or(Error::Overflow)
                })
        };
        let received = sum(&outputs)?
            .checked_sub(sum(&inputs)?)
            .ok_or(Error::Recipient)?;
        require(received >= claim, Error::Recipient)?;
    }
    Ok(())
}
