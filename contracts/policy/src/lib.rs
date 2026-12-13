#![no_std]

mod wide {
    uint::construct_uint! { pub struct U256(4); }
}
use wide::U256;

pub const LENGTH: usize = 345;
pub const MAX_STEPS: u16 = 4096;
pub const TIMESTAMP: u64 = 0x4000_0000_0000_0000;
pub const MAGIC: &[u8; 8] = b"TAPRES02";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Policy {
    pub owner: [u8; 32],
    pub beneficiary: [u8; 32],
    pub recipient: [u8; 33],
    pub floor: u64,
    pub name: [u8; 64],
    pub initial: u64,
    pub payment: u64,
    pub interval: u64,
    pub start: u64,
    pub savings: u64,
    pub curve: u64,
    pub minimum: u64,
    pub wait: u64,
    pub wait_rate: u64,
    pub destroy: u64,
}
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Flow {
    pub balance: u64,
    pub credit: u64,
    pub first_deposit: u64,
    pub funded: u64,
    pub activated: u64,
    pub settled: u64,
    pub fallback: u64,
    pub last_event: u64,
    pub released: u128,
    pub sequence: u64,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct State {
    pub policy: Policy,
    pub flow: Flow,
}

#[repr(i8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    Encoding = 5,
    Policy = 6,
    Overflow = 7,
    Time = 8,
    CatchUp = 9,
    NoDue = 10,
    Credit = 11,
    Continuity = 12,
    Accounting = 13,
    Recipient = 14,
    Identity = 15,
    Deposit = 16,
    Witness = 17,
}
pub type Result<T> = core::result::Result<T, Error>;
fn add(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b).ok_or(Error::Overflow)
}

impl Policy {
    pub fn validate(&self) -> Result<()> {
        let end = self.name.iter().position(|b| *b == 0).unwrap_or(64);
        let name = core::str::from_utf8(&self.name[..end]).map_err(|_| Error::Policy)?;
        if name.trim().is_empty()
            || self.name[end..].iter().any(|b| *b != 0)
            || name.chars().any(|c| c.is_control())
        {
            return Err(Error::Policy);
        }
        if (self.recipient != [0; 33] && !matches!(self.recipient[0], 2 | 3))
            || self.floor == 0
            || self.initial == 0
            || self.payment == 0
            || self.payment > self.initial
            || !(1..=31_536_000).contains(&self.interval)
            || self.start > 4_102_444_800
            || self.savings > 2
            || self.curve > 1
            || (self.savings == 0 && (self.minimum != 0 || self.curve != 0))
            || (self.savings != 0 && (self.minimum == 0 || self.minimum > self.payment))
            || !(60..=31_536_000).contains(&self.wait)
            || !(1..=10_000).contains(&self.wait_rate)
            || (self.destroy != 0 && (self.destroy <= self.start || self.destroy > 4_102_444_800))
        {
            return Err(Error::Policy);
        }
        Ok(())
    }
    pub fn payment_at(&self, balance: u64) -> u64 {
        if balance == 0 {
            return 0;
        }
        let mut amount = U256::from(self.payment);
        if self.savings != 0 {
            let b = U256::from(balance);
            let r = U256::from(self.initial);
            amount = if self.curve == 1 && balance < self.initial {
                amount * b * b / (r * r)
            } else {
                amount * b / r
            };
            amount = amount.max(U256::from(self.minimum));
            if self.savings == 2 {
                amount = amount.min(U256::from(self.payment));
            }
        }
        amount.min(U256::from(balance)).as_u64()
    }
}
impl State {
    pub fn initial(policy: Policy) -> Result<Self> {
        policy.validate()?;
        Ok(Self {
            policy,
            flow: Flow::default(),
        })
    }
    pub fn capacity(&self) -> Result<u64> {
        add(self.policy.floor, add(self.flow.balance, self.flow.credit)?)
    }
    pub fn encode(&self) -> [u8; LENGTH] {
        let p = &self.policy;
        let f = &self.flow;
        let mut bytes = [0u8; LENGTH];
        bytes[..8].copy_from_slice(MAGIC);
        bytes[8..40].copy_from_slice(&p.owner);
        bytes[40..72].copy_from_slice(&p.beneficiary);
        bytes[72..136].copy_from_slice(&p.name);
        let words = [
            p.floor,
            p.initial,
            p.payment,
            p.interval,
            p.start,
            p.savings,
            p.curve,
            p.minimum,
            p.wait,
            p.wait_rate,
            p.destroy,
            f.balance,
            f.credit,
            f.first_deposit,
            f.funded,
            f.activated,
            f.settled,
            f.fallback,
            f.last_event,
            f.released as u64,
            (f.released >> 64) as u64,
            f.sequence,
        ];
        for (i, word) in words.iter().enumerate() {
            bytes[136 + i * 8..144 + i * 8].copy_from_slice(&word.to_le_bytes());
        }
        bytes[312..345].copy_from_slice(&p.recipient);
        bytes
    }
    pub fn decode(bytes: &[u8]) -> Result<Self> {
        if bytes.len() != LENGTH || &bytes[..8] != MAGIC {
            return Err(Error::Encoding);
        }
        let mut w = [0u64; 22];
        for (i, word) in w.iter_mut().enumerate() {
            *word = u64::from_le_bytes(
                bytes[136 + i * 8..144 + i * 8]
                    .try_into()
                    .map_err(|_| Error::Encoding)?,
            );
        }
        let state = Self {
            policy: Policy {
                owner: bytes[8..40].try_into().unwrap(),
                beneficiary: bytes[40..72].try_into().unwrap(),
                recipient: bytes[312..345].try_into().unwrap(),
                name: bytes[72..136].try_into().unwrap(),
                floor: w[0],
                initial: w[1],
                payment: w[2],
                interval: w[3],
                start: w[4],
                savings: w[5],
                curve: w[6],
                minimum: w[7],
                wait: w[8],
                wait_rate: w[9],
                destroy: w[10],
            },
            flow: Flow {
                balance: w[11],
                credit: w[12],
                first_deposit: w[13],
                funded: w[14],
                activated: w[15],
                settled: w[16],
                fallback: w[17],
                last_event: w[18],
                released: w[19] as u128 | ((w[20] as u128) << 64),
                sequence: w[21],
            },
        };
        state.policy.validate()?;
        state.capacity()?;
        Ok(state)
    }
    fn clock(&self) -> Result<Option<(bool, u64, u64)>> {
        let p = &self.policy;
        let f = &self.flow;
        if f.funded != 0 {
            let anchor = f.funded.max(p.start);
            return Ok(Some((
                true,
                if f.activated == 0 { anchor } else { f.settled },
                p.interval,
            )));
        }
        if f.first_deposit != 0 {
            return Ok(Some((
                false,
                if f.fallback == 0 {
                    add(f.first_deposit, p.wait)?.max(p.start)
                } else {
                    f.fallback
                },
                60,
            )));
        }
        Ok(None)
    }
    fn check_time(&self, now: u64) -> Result<()> {
        if now == 0 || now > 4_102_444_800 || now < self.flow.last_event {
            Err(Error::Time)
        } else {
            Ok(())
        }
    }
    fn activate(&mut self, now: u64) {
        if self.flow.funded != 0
            && self.flow.activated == 0
            && now >= self.flow.funded.max(self.policy.start)
        {
            self.flow.activated = self.flow.funded.max(self.policy.start);
            self.flow.settled = self.flow.activated;
        }
    }
    fn sequence(&mut self) -> Result<()> {
        self.flow.sequence = add(self.flow.sequence, 1)?;
        self.capacity()?;
        Ok(())
    }
    pub fn deposit(&self, amount: u64, confirmed: u64, now: u64) -> Result<Self> {
        self.check_time(now)?;
        if amount == 0 || confirmed == 0 || confirmed > now {
            return Err(Error::Deposit);
        }
        let mut next = self.clone();
        if let Some((normal, through, interval)) = self.clock()? {
            if self.flow.balance != 0 && add(through, interval)? < now {
                return Err(Error::CatchUp);
            }
            if self.flow.balance == 0 && now > through {
                // Empty intervals never become debt payable from a later deposit.
                let skipped = (now - through - 1) / interval;
                let through = add(through, skipped * interval)?;
                if normal {
                    next.activate(now);
                    next.flow.settled = through;
                } else {
                    next.flow.fallback = through;
                }
            }
        }
        next.flow.balance = add(next.flow.balance, amount)?;
        if next.flow.first_deposit == 0 {
            next.flow.first_deposit = confirmed;
        }
        if next.flow.funded == 0 && next.flow.balance >= next.policy.initial {
            next.flow.funded = now;
        }
        next.activate(now);
        next.flow.last_event = now;
        next.sequence()?;
        Ok(next)
    }
    pub fn accrue(&self, now: u64, steps: u16) -> Result<Self> {
        self.check_time(now)?;
        if steps == 0 || steps > MAX_STEPS {
            return Err(Error::Witness);
        }
        let mut next = self.clone();
        next.activate(now);
        let mut changed = false;
        for _ in 0..steps {
            let Some((normal, through, interval)) = next.clock()? else {
                break;
            };
            let due = add(through, interval)?;
            if due > now {
                break;
            }
            let amount = if normal {
                next.policy.payment_at(next.flow.balance)
            } else {
                if next.flow.balance == 0 {
                    0
                } else {
                    ((next.flow.balance as u128 * next.policy.wait_rate as u128
                        / 10_000_000_000u128) as u64)
                        .max(1)
                }
            };
            next.flow.balance -= amount;
            next.flow.credit = add(next.flow.credit, amount)?;
            let end = if next.flow.balance == 0 {
                add(through, ((now - through) / interval) * interval)?
            } else {
                due
            };
            if normal {
                next.flow.settled = end;
            } else {
                next.flow.fallback = end;
            }
            next.flow.last_event = next.flow.last_event.max(end);
            changed = true;
        }
        if !changed {
            return Err(Error::NoDue);
        }
        next.sequence()?;
        Ok(next)
    }
    pub fn claim(&self, amount: u64) -> Result<Self> {
        if amount == 0 || amount > self.flow.credit {
            return Err(Error::Credit);
        }
        let mut next = self.clone();
        next.flow.credit -= amount;
        next.flow.released = next
            .flow
            .released
            .checked_add(amount as u128)
            .ok_or(Error::Overflow)?;
        next.sequence()?;
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn state() -> State {
        State::initial(Policy {
            owner: [1; 32],
            beneficiary: [2; 32],
            recipient: [0; 33],
            name: [b'x'; 64],
            floor: 500,
            initial: 1000,
            payment: 10,
            interval: 60,
            start: 0,
            savings: 0,
            curve: 0,
            minimum: 0,
            wait: 60,
            wait_rate: 100,
            destroy: 0,
        })
        .unwrap()
    }
    #[test]
    fn accrual_cannot_spend_future_salary() {
        let s = state().deposit(1000, 100, 100).unwrap();
        assert_eq!(s.accrue(159, 1), Err(Error::NoDue));
        let s = s.accrue(220, 2).unwrap();
        assert_eq!((s.flow.balance, s.flow.credit), (980, 20));
        assert_eq!(s.accrue(220, 1), Err(Error::NoDue));
        assert_eq!(s.claim(21), Err(Error::Credit));
        let c = s.claim(20).unwrap();
        assert_eq!((c.flow.released, c.capacity().unwrap()), (20, 1480));
    }
    #[test]
    fn savings_uses_wide_integer_arithmetic() {
        let mut p = state().policy;
        p.savings = 1;
        p.curve = 1;
        p.minimum = 1;
        assert_eq!(p.payment_at(500), 2);
        p.initial = u64::MAX;
        p.payment = u64::MAX;
        assert_eq!(p.payment_at(u64::MAX - 1), u64::MAX - 2);
    }
    #[test]
    fn waiting_dust_is_earned_but_not_a_fake_transfer() {
        let s = state().deposit(1, 100, 100).unwrap();
        assert_eq!(s.accrue(219, 1), Err(Error::NoDue));
        let s = s.accrue(220, 1).unwrap();
        assert_eq!((s.flow.balance, s.flow.credit), (0, 1));
    }
    #[test]
    fn deposits_cannot_reprice_overdue_payments() {
        let s = state().deposit(1000, 100, 100).unwrap();
        assert_eq!(s.deposit(1000, 200, 200), Err(Error::CatchUp));
        let s = s.accrue(200, 1).unwrap().deposit(1000, 200, 200).unwrap();
        assert_eq!(s.flow.credit, 10);
    }
    #[test]
    fn encoding_is_canonical_and_never_mutates_policy() {
        let s = state();
        assert_eq!(State::decode(&s.encode()), Ok(s.clone()));
        assert_eq!(
            s.policy,
            s.deposit(1000, 100, 100)
                .unwrap()
                .accrue(500, 6)
                .unwrap()
                .policy
        );
    }
}

#[cfg(test)]
mod counter_tests {
    use super::*;
    #[test]
    fn cumulative_release_is_not_limited_to_one_cells_capacity_range() {
        let bytes = include_str!("../../tests/fixtures/v2-state.hex").trim();
        let mut encoded = [0u8; LENGTH];
        for (i, pair) in bytes.as_bytes().chunks(2).enumerate() {
            encoded[i] = u8::from_str_radix(core::str::from_utf8(pair).unwrap(), 16).unwrap();
        }
        let mut state = State::decode(&encoded).unwrap();
        state.flow.released = u64::MAX as u128;
        state.flow.credit = 1;
        let paid = state.claim(1).unwrap();
        assert_eq!(paid.flow.released, 1u128 << 64);
        assert_eq!(State::decode(&paid.encode()), Ok(paid));
    }
}
