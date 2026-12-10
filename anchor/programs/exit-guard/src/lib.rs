//! Exit guard: holds a wallet's exit plan for one token and the lowest price it
//! will accept. The floor check lives on-chain so no server can sell below it.
//!
//! Current scope: create and cancel plans, plus the floor check used by the
//! upcoming sell instruction.

use anchor_lang::prelude::*;

declare_id!("CzssWzKrV6w9w8VTtAMyESwBirHW3HSCvnGEwkagUV8h");

/// Prices are stored as output atomic units per input atomic unit, scaled by 1e12.
pub const PRICE_SCALE: u128 = 1_000_000_000_000;

#[program]
pub mod exit_guard {
    use super::*;

    pub fn create_plan(ctx: Context<CreatePlan>, min_price: u64, expires_at: i64) -> Result<()> {
        require!(min_price > 0, ExitGuardError::InvalidMinPrice);
        require!(
            expires_at > Clock::get()?.unix_timestamp,
            ExitGuardError::AlreadyExpired
        );

        let plan = &mut ctx.accounts.plan;
        plan.owner = ctx.accounts.owner.key();
        plan.mint = ctx.accounts.mint.key();
        plan.min_price = min_price;
        plan.expires_at = expires_at;
        plan.bump = ctx.bumps.plan;
        Ok(())
    }

    /// The owner can cancel at any time; the account's rent goes back to them.
    pub fn cancel_plan(_ctx: Context<CancelPlan>) -> Result<()> {
        Ok(())
    }
}

#[derive(Accounts)]
pub struct CreatePlan<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: only its address is stored, to bind the plan to one token mint.
    pub mint: UncheckedAccount<'info>,
    #[account(
        init,
        payer = owner,
        space = 8 + Plan::INIT_SPACE,
        seeds = [b"plan", owner.key().as_ref(), mint.key().as_ref()],
        bump,
    )]
    pub plan: Account<'info, Plan>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelPlan<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        close = owner,
        has_one = owner,
        seeds = [b"plan", owner.key().as_ref(), plan.mint.as_ref()],
        bump = plan.bump,
    )]
    pub plan: Account<'info, Plan>,
}

#[account]
#[derive(InitSpace)]
pub struct Plan {
    pub owner: Pubkey,
    pub mint: Pubkey,
    /// Lowest accepted price, see [`PRICE_SCALE`].
    pub min_price: u64,
    pub expires_at: i64,
    pub bump: u8,
}

impl Plan {
    /// True when selling `amount_in` for `amount_out` is at or above the plan's lowest price.
    pub fn allows_sale(&self, amount_in: u64, amount_out: u64) -> bool {
        meets_floor(amount_in, amount_out, self.min_price)
    }
}

/// `amount_out / amount_in >= min_price / PRICE_SCALE`, in integer math without overflow.
pub fn meets_floor(amount_in: u64, amount_out: u64, min_price: u64) -> bool {
    if amount_in == 0 {
        return false;
    }
    (amount_out as u128) * PRICE_SCALE >= (amount_in as u128) * (min_price as u128)
}

#[error_code]
pub enum ExitGuardError {
    #[msg("Lowest price must be greater than zero")]
    InvalidMinPrice,
    #[msg("End date must be in the future")]
    AlreadyExpired,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_sales_at_or_above_the_floor() {
        // Floor: 0.5 output units per input unit.
        let min_price = (PRICE_SCALE / 2) as u64;
        assert!(meets_floor(1_000, 500, min_price));
        assert!(meets_floor(1_000, 501, min_price));
    }

    #[test]
    fn rejects_sales_below_the_floor() {
        let min_price = (PRICE_SCALE / 2) as u64;
        assert!(!meets_floor(1_000, 499, min_price));
        assert!(!meets_floor(0, 1, min_price));
    }

    #[test]
    fn does_not_overflow_on_large_amounts() {
        assert!(meets_floor(u64::MAX, u64::MAX, PRICE_SCALE as u64));
        assert!(!meets_floor(u64::MAX, u64::MAX - 1, PRICE_SCALE as u64));
    }
}
