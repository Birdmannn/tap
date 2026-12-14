use ckb_testtool::{
    builtin::ALWAYS_SUCCESS,
    ckb_types::{
        bytes::Bytes,
        core::{HeaderBuilder, ScriptHashType, TransactionBuilder, TransactionView},
        packed::{CellInput, CellOutput, OutPoint, Script, WitnessArgs},
        prelude::*,
    },
    context::Context,
};
use tap_policy::{Policy, State, TIMESTAMP};

const CKB: u64 = 100_000_000;
#[test]
fn typescript_and_vm_share_the_same_encoding() {
    let hex = include_str!("../fixtures/v2-state.hex").trim();
    let bytes: Vec<u8> = hex
        .as_bytes()
        .chunks(2)
        .map(|c| u8::from_str_radix(core::str::from_utf8(c).unwrap(), 16).unwrap())
        .collect();
    let state = State::decode(&bytes).unwrap();
    assert_eq!(state.encode().as_slice(), bytes.as_slice());
    assert_eq!(state.policy.payment, 100 * CKB);
    assert_eq!(state.flow.sequence, 0);
}
struct Case {
    ctx: Context,
    state: State,
    ty: Script,
    lock: Script,
    owner: Script,
    payee: Script,
    funding: OutPoint,
}
impl Case {
    fn new() -> Self {
        let mut ctx = Context::default();
        let binary = std::fs::read("../target/riscv64imac-unknown-none-elf/release/tap-reserve")
            .expect("build contract first");
        let code = ctx.deploy_cell(binary.into());
        let always = ctx.deploy_cell(ALWAYS_SUCCESS.clone());
        let owner = ctx
            .build_script_with_hash_type(&always, ScriptHashType::Data1, Bytes::new())
            .unwrap();
        let payee = ctx
            .build_script_with_hash_type(&always, ScriptHashType::Data1, Bytes::from(vec![1]))
            .unwrap();
        let funding = ctx.create_cell(
            CellOutput::new_builder()
                .capacity(10_000 * CKB)
                .lock(owner.clone())
                .build(),
            Bytes::new(),
        );
        let input = CellInput::new_builder()
            .previous_output(funding.clone())
            .build();
        let mut preimage = input.as_slice().to_vec();
        preimage.extend_from_slice(&0u64.to_le_bytes());
        let id = ckb_testtool::ckb_hash::blake2b_256(&preimage);
        let mut args = owner.calc_script_hash().as_slice().to_vec();
        args.extend_from_slice(&id);
        let ty = ctx
            .build_script_with_hash_type(&code, ScriptHashType::Data1, args.into())
            .unwrap();
        let lock = ctx
            .build_script_with_hash_type(
                &code,
                ScriptHashType::Data1,
                ty.calc_script_hash().as_bytes(),
            )
            .unwrap();
        let state = State::initial(Policy {
            owner: owner.calc_script_hash().unpack(),
            beneficiary: payee.calc_script_hash().unpack(),
            recipient: [0; 33],
            name: [b'x'; 64],
            floor: 1000 * CKB,
            initial: 1000 * CKB,
            payment: 100 * CKB,
            interval: 60,
            start: 0,
            savings: 0,
            curve: 0,
            minimum: 0,
            wait: 60,
            wait_rate: 100,
            destroy: 0,
        })
        .unwrap();
        Self {
            ctx,
            state,
            ty,
            lock,
            owner,
            payee,
            funding,
        }
    }
    fn cell(&self, state: &State) -> CellOutput {
        CellOutput::new_builder()
            .capacity(state.capacity().unwrap())
            .lock(self.lock.clone())
            .type_(Some(self.ty.clone()).pack())
            .build()
    }
    fn creation(&mut self, state: &State) -> TransactionView {
        let tx = TransactionBuilder::default()
            .input(
                CellInput::new_builder()
                    .previous_output(self.funding.clone())
                    .build(),
            )
            .output(self.cell(state))
            .output_data(Bytes::copy_from_slice(&state.encode()).pack())
            .build();
        self.ctx.complete_tx(tx)
    }
    fn transition(
        &mut self,
        before: &State,
        after: &State,
        kind: u8,
        steps: u16,
        claim: u64,
        now: u64,
    ) -> TransactionView {
        let input = self
            .ctx
            .create_cell(self.cell(before), Bytes::copy_from_slice(&before.encode()));
        let mut cmd = vec![kind];
        cmd.extend_from_slice(&steps.to_le_bytes());
        cmd.extend_from_slice(&claim.to_le_bytes());
        let mut tx = TransactionBuilder::default()
            .input(
                CellInput::new_builder()
                    .previous_output(input)
                    .since(TIMESTAMP | now)
                    .build(),
            )
            .output(self.cell(after))
            .output_data(Bytes::copy_from_slice(&after.encode()).pack())
            .witness(
                WitnessArgs::new_builder()
                    .input_type(Some(Bytes::from(cmd)).pack())
                    .build()
                    .as_bytes()
                    .pack(),
            );
        if claim > 0 {
            tx = tx
                .output(
                    CellOutput::new_builder()
                        .capacity(claim)
                        .lock(self.payee.clone())
                        .build(),
                )
                .output_data(Bytes::new().pack());
        }
        self.ctx.complete_tx(tx.build())
    }
    fn verify(&self, tx: &TransactionView) -> bool {
        match self.ctx.verify_tx(tx, 100_000_000) {
            Ok(_) => true,
            Err(e) => {
                eprintln!("{e:?}");
                false
            }
        }
    }
    fn funded(&self) -> State {
        self.state.deposit(1000 * CKB, 100, 100).unwrap()
    }
}

#[test]
fn creation_is_validated_by_ckb_vm() {
    let mut c = Case::new();
    let s = c.state.clone();
    let tx = c.creation(&s);
    assert!(c.verify(&tx));
    let mut invalid = s;
    invalid.flow.balance = 1;
    let tx = c.creation(&invalid);
    assert!(!c.verify(&tx));
}
#[test]
fn verified_deposit_and_batched_release() {
    let mut c = Case::new();
    let before = c.state.clone();
    let after = c.funded();
    let deposit = c.ctx.create_cell(
        CellOutput::new_builder()
            .capacity(1000 * CKB)
            .lock(c.lock.clone())
            .build(),
        Bytes::new(),
    );
    let header = HeaderBuilder::default().timestamp(100_000u64).build();
    c.ctx.insert_header(header.clone());
    c.ctx
        .link_cell_with_block(deposit.clone(), header.hash(), 0);
    let tx = c.transition(&before, &after, 1, 0, 0, 100);
    let tx = c.ctx.complete_tx(
        tx.as_advanced_builder()
            .input(CellInput::new_builder().previous_output(deposit).build())
            .header_dep(header.hash())
            .build(),
    );
    assert!(c.verify(&tx));
    let paid = after.accrue(160, 1).unwrap().claim(100 * CKB).unwrap();
    let tx = c.transition(&after, &paid, 2, 1, 100 * CKB, 160);
    assert!(c.verify(&tx));
}
#[test]
fn no_early_or_extra_payment_even_with_owner_approval() {
    let mut c = Case::new();
    let before = c.funded();
    let after = before.accrue(160, 1).unwrap().claim(100 * CKB).unwrap();
    let early = c.transition(&before, &after, 2, 1, 100 * CKB, 159);
    assert!(!c.verify(&early));
    let mut extra = after.clone();
    extra.flow.balance -= CKB;
    extra.flow.released += CKB as u128;
    let tx = c.transition(&before, &extra, 2, 1, 101 * CKB, 160);
    assert!(!c.verify(&tx));
}
#[test]
fn recipient_plan_lock_and_identity_cannot_change() {
    let mut c = Case::new();
    let before = c.funded();
    let after = before.accrue(160, 1).unwrap().claim(100 * CKB).unwrap();
    let mut changed = after.clone();
    changed.policy.payment *= 2;
    let tx = c.transition(&before, &changed, 2, 1, 100 * CKB, 160);
    assert!(!c.verify(&tx));
    let tx = c.transition(&before, &after, 2, 1, 100 * CKB, 160);
    let mut outputs: Vec<_> = tx.outputs().into_iter().collect();
    outputs[1] = outputs[1]
        .clone()
        .as_builder()
        .lock(c.owner.clone())
        .build();
    let tx = c
        .ctx
        .complete_tx(tx.as_advanced_builder().set_outputs(outputs).build());
    assert!(!c.verify(&tx));
    let tx = c.transition(&before, &after, 2, 1, 100 * CKB, 160);
    let mut outputs: Vec<_> = tx.outputs().into_iter().collect();
    outputs[0] = outputs[0]
        .clone()
        .as_builder()
        .lock(c.owner.clone())
        .build();
    let tx = c
        .ctx
        .complete_tx(tx.as_advanced_builder().set_outputs(outputs).build());
    assert!(!c.verify(&tx));
    let tx = c.transition(&before, &after, 2, 1, 100 * CKB, 160);
    let tx = c.ctx.complete_tx(
        tx.as_advanced_builder()
            .set_outputs(vec![
                CellOutput::new_builder()
                    .capacity(2000 * CKB)
                    .lock(c.owner.clone())
                    .build(),
            ])
            .set_outputs_data(vec![Bytes::new().pack()])
            .build(),
    );
    assert!(!c.verify(&tx));
}
#[test]
fn credited_salary_survives_small_payments_and_cannot_be_claimed_twice() {
    let mut c = Case::new();
    let before = c.funded();
    let accrued = before.accrue(220, 2).unwrap();
    let tx = c.transition(&before, &accrued, 2, 2, 0, 220);
    assert!(c.verify(&tx));
    let after = accrued.claim(200 * CKB).unwrap();
    let tx = c.transition(&accrued, &after, 3, 0, 200 * CKB, 220);
    assert!(c.verify(&tx));
    let tx = c.transition(&after, &after, 3, 0, 200 * CKB, 220);
    assert!(!c.verify(&tx));
}

#[test]
fn a_beneficiary_input_cannot_be_counted_as_a_new_salary_payment() {
    let mut c = Case::new();
    let before = c.funded();
    let after = before.accrue(160, 1).unwrap().claim(100 * CKB).unwrap();
    let tx = c.transition(&before, &after, 2, 1, 100 * CKB, 160);
    let prior = c.ctx.create_cell(
        CellOutput::new_builder()
            .capacity(100 * CKB)
            .lock(c.payee.clone())
            .build(),
        Bytes::new(),
    );
    let tx = c.ctx.complete_tx(
        tx.as_advanced_builder()
            .input(CellInput::new_builder().previous_output(prior).build())
            .build(),
    );
    assert!(!c.verify(&tx));
}

#[test]
fn relative_since_and_capacity_leakage_are_rejected() {
    let mut c = Case::new();
    let before = c.funded();
    let after = before.accrue(160, 1).unwrap();
    let tx = c.transition(&before, &after, 2, 1, 0, 160);
    let input = tx
        .inputs()
        .get(0)
        .unwrap()
        .as_builder()
        .since(0x80000000000000a0u64)
        .build();
    let bad = c
        .ctx
        .complete_tx(tx.as_advanced_builder().set_inputs(vec![input]).build());
    assert!(!c.verify(&bad));
    let tx = c.transition(&before, &after, 2, 1, 0, 160);
    let output = tx
        .outputs()
        .get(0)
        .unwrap()
        .as_builder()
        .capacity(after.capacity().unwrap() - CKB)
        .build();
    let bad = c
        .ctx
        .complete_tx(tx.as_advanced_builder().set_outputs(vec![output]).build());
    assert!(!c.verify(&bad));
}

#[test]
fn finite_destroy_plans_are_explicitly_unsupported_in_v1() {
    let mut c = Case::new();
    let mut s = c.state.clone();
    s.policy.destroy = 4_000_000_000;
    let tx = c.creation(&s);
    assert!(!c.verify(&tx));
}

#[test]
fn recipient_choice_is_validated_and_cannot_be_replaced() {
    let mut c = Case::new();
    let mut before = c.funded();
    before.policy.recipient = [1; 33];
    assert!(State::decode(&before.encode()).is_err());
    before.policy.recipient = [0; 33];
    before.policy.recipient[0] = 2;
    before.policy.recipient[32] = 1;
    let after = before.accrue(160, 1).unwrap();
    let valid = c.transition(&before, &after, 2, 1, 0, 160);
    assert!(c.verify(&valid));
    let mut changed = after.clone();
    changed.policy.recipient[32] = 2;
    let bad = c.transition(&before, &changed, 2, 1, 0, 160);
    assert!(!c.verify(&bad));
    changed.policy.recipient = [0; 33];
    let bad = c.transition(&before, &changed, 2, 1, 0, 160);
    assert!(!c.verify(&bad));
}

#[test]
fn operator_capacity_can_cover_the_output_minimum_for_final_reimbursement() {
    let mut c = Case::new();
    let mut before = c.state.clone();
    before.flow.credit = 4 * CKB;
    before.flow.last_event = 100;
    let after = before.claim(4 * CKB).unwrap();
    let tx = c.transition(&before, &after, 3, 0, 4 * CKB, 160);
    let donor = c.ctx.create_cell(
        CellOutput::new_builder()
            .capacity(100 * CKB)
            .lock(c.owner.clone())
            .build(),
        Bytes::new(),
    );
    let payment = tx
        .outputs()
        .get(1)
        .unwrap()
        .as_builder()
        .capacity(61 * CKB)
        .build();
    let tx = c.ctx.complete_tx(
        tx.as_advanced_builder()
            .input(CellInput::new_builder().previous_output(donor).build())
            .set_outputs(vec![c.cell(&after), payment])
            .build(),
    );
    assert!(c.verify(&tx));
    assert_eq!(after.capacity().unwrap(), before.policy.floor);
    assert_eq!(after.flow.released, 4 * CKB as u128);
}

#[test]
fn a_large_steep_savings_batch_stays_within_the_vm_cycle_budget() {
    let mut c = Case::new();
    let mut before = c.funded();
    before.policy.savings = 1;
    before.policy.curve = 1;
    before.policy.minimum = 1;
    let now = 100 + 4096 * 60;
    let after = before.accrue(now, 4096).unwrap();
    let tx = c.transition(&before, &after, 2, 4096, 0, now);
    let cycles = c
        .ctx
        .verify_tx(&tx, 500_000_000)
        .expect("bounded batch must execute in CKB-VM");
    assert!(cycles < 500_000_000);
}
