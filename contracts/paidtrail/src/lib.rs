//! Paidtrail stores two things: a payer's confirmation that payments to someone
//! were for work, and the fingerprint of an income statement.
//!
//! It has no admin, cannot be upgraded, holds no money and stores no names.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
};

#[cfg(test)]
mod test;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Confirmation {
    pub since: u64,
    pub until: u64,
    pub confirmed_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StatementRecord {
    pub published_at: u64,
    pub expires_at: u64,
    pub cancelled: bool,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    InvalidParties = 2,
    InvalidPeriod = 3,
    InvalidExpiry = 4,
    AlreadyPublished = 5,
}

#[contracttype]
#[derive(Clone)]
pub(crate) enum Key {
    Confirm(Address, Address),
    Statement(Address, BytesN<32>),
}

#[contractevent]
pub struct Confirmed {
    #[topic]
    pub payer: Address,
    #[topic]
    pub payee: Address,
    pub since: u64,
    pub until: u64,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub payer: Address,
    #[topic]
    pub payee: Address,
}

#[contractevent]
pub struct Published {
    #[topic]
    pub owner: Address,
    #[topic]
    pub hash: BytesN<32>,
    pub expires_at: u64,
}

#[contractevent]
pub struct Cancelled {
    #[topic]
    pub owner: Address,
    #[topic]
    pub hash: BytesN<32>,
}

#[contract]
pub struct Paidtrail;

/// A statement may stay valid for at most 90 days.
const MAX_EXPIRY: u64 = 90 * 24 * 60 * 60;

#[contractimpl]
impl Paidtrail {
    /// The payer states that their payments to `payee` between `since` and
    /// `until` were for work. Replaces any earlier confirmation for the pair.
    pub fn confirm(
        env: Env,
        payer: Address,
        payee: Address,
        since: u64,
        until: u64,
    ) -> Result<(), Error> {
        payer.require_auth();
        if payer == payee {
            return Err(Error::InvalidParties);
        }
        let now = env.ledger().timestamp();
        if since > until || until > now {
            return Err(Error::InvalidPeriod);
        }
        let key = Key::Confirm(payer.clone(), payee.clone());
        let confirmation = Confirmation {
            since,
            until,
            confirmed_at: now,
        };
        env.storage().persistent().set(&key, &confirmation);
        keep_alive(&env, &key);
        Confirmed {
            payer,
            payee,
            since,
            until,
        }
        .publish(&env);
        Ok(())
    }

    /// The payer takes their confirmation back.
    pub fn withdraw(env: Env, payer: Address, payee: Address) -> Result<(), Error> {
        payer.require_auth();
        let key = Key::Confirm(payer.clone(), payee.clone());
        if !env.storage().persistent().has(&key) {
            return Err(Error::NotFound);
        }
        env.storage().persistent().remove(&key);
        Withdrawn { payer, payee }.publish(&env);
        Ok(())
    }

    pub fn get_confirmation(env: Env, payer: Address, payee: Address) -> Option<Confirmation> {
        env.storage().persistent().get(&Key::Confirm(payer, payee))
    }

    /// The owner of an account publishes the fingerprint of a statement about it.
    pub fn publish(
        env: Env,
        owner: Address,
        hash: BytesN<32>,
        expires_at: u64,
    ) -> Result<(), Error> {
        owner.require_auth();
        let now = env.ledger().timestamp();
        if expires_at <= now || expires_at > now + MAX_EXPIRY {
            return Err(Error::InvalidExpiry);
        }
        let key = Key::Statement(owner.clone(), hash.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyPublished);
        }
        let record = StatementRecord {
            published_at: now,
            expires_at,
            cancelled: false,
        };
        env.storage().persistent().set(&key, &record);
        keep_alive(&env, &key);
        Published {
            owner,
            hash,
            expires_at,
        }
        .publish(&env);
        Ok(())
    }

    /// Marks a statement cancelled. The record stays, so readers see "cancelled"
    /// and not "never published".
    pub fn cancel(env: Env, owner: Address, hash: BytesN<32>) -> Result<(), Error> {
        owner.require_auth();
        let key = Key::Statement(owner.clone(), hash.clone());
        let mut record: StatementRecord = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::NotFound)?;
        record.cancelled = true;
        env.storage().persistent().set(&key, &record);
        keep_alive(&env, &key);
        Cancelled { owner, hash }.publish(&env);
        Ok(())
    }

    pub fn get_statement(env: Env, owner: Address, hash: BytesN<32>) -> Option<StatementRecord> {
        env.storage().persistent().get(&Key::Statement(owner, hash))
    }
}

/// Extends an entry's lifetime to the most the network allows.
fn keep_alive(env: &Env, key: &Key) {
    let max = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(key, max, max);
}
