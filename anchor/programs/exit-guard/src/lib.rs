//! Exit guard: lets a server ("executor") sell parts of a wallet's token
//! position through a swap without the wallet signing each part, while the
//! program guarantees no part returns less than the wallet's lowest price.
//!
//! Flow, all inside ONE transaction:
//!   1. `execute_part`  moves one part from the owner's token account to the
//!      executor (the plan PDA is the SPL delegate) and records the owner's
//!      output balance.
//!   2. the swap (e.g. Jupiter) pays the output token into the owner's account.
//!   3. `finish_part`   checks the owner's output balance grew by at least the
//!      part's `min_out`; otherwise the whole transaction fails, which also
//!      reverts the transfer in step 1.
//!
//! `execute_part` refuses to run unless a later top-level `finish_part` for the
//! same plan is present in the transaction.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{get_stack_height, TRANSACTION_LEVEL_STACK_HEIGHT};
use anchor_lang::solana_program::sysvar::instructions::{
    load_current_index_checked, load_instruction_at_checked,
};
use anchor_lang::solana_program::sysvar;
use anchor_lang::Discriminator;
use anchor_spl::token_interface::{
    transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked,
};

declare_id!("CzssWzKrV6w9w8VTtAMyESwBirHW3HSCvnGEwkagUV8h");

pub const MAX_PARTS: usize = 12;
pub const PLAN_SEED: &[u8] = b"plan";

#[program]
pub mod exit_guard {
    use super::*;

    pub fn create_plan(
        ctx: Context<CreatePlan>,
        size_limit: u64,
        expires_at: i64,
        parts: Vec<PartInput>,
    ) -> Result<()> {
        validate_parts(size_limit, &parts)?;
        require!(
            expires_at > Clock::get()?.unix_timestamp,
            ExitGuardError::AlreadyExpired
        );

        let plan = &mut ctx.accounts.plan;
        plan.owner = ctx.accounts.owner.key();
        plan.mint = ctx.accounts.mint.key();
        plan.output_mint = ctx.accounts.output_mint.key();
        plan.executor = ctx.accounts.executor.key();
        plan.size_limit = size_limit;
        plan.sold = 0;
        plan.expires_at = expires_at;
        plan.bump = ctx.bumps.plan;
        plan.pending = false;
        plan.pending_part = 0;
        plan.pending_output = Pubkey::default();
        plan.pending_output_before = 0;
        plan.parts = parts
            .iter()
            .map(|p| Part {
                amount: p.amount,
                min_out: p.min_out,
                executed: false,
            })
            .collect();
        Ok(())
    }

    /// The owner can cancel at any time; the account's rent goes back to them.
    pub fn cancel_plan(_ctx: Context<CancelPlan>) -> Result<()> {
        Ok(())
    }

    pub fn execute_part(ctx: Context<ExecutePart>, part_index: u8) -> Result<()> {
        let plan = &ctx.accounts.plan;
        require!(!plan.pending, ExitGuardError::SalePending);
        require!(
            Clock::get()?.unix_timestamp <= plan.expires_at,
            ExitGuardError::PlanExpired
        );
        let i = part_index as usize;
        require!(i < plan.parts.len(), ExitGuardError::InvalidPartIndex);
        let part = &plan.parts[i];
        require!(!part.executed, ExitGuardError::PartAlreadyExecuted);
        let amount = part.amount;
        let new_sold = plan
            .sold
            .checked_add(amount)
            .ok_or(ExitGuardError::OverSizeLimit)?;
        require!(new_sold <= plan.size_limit, ExitGuardError::OverSizeLimit);

        // Must be called directly by the transaction (not via CPI), so the
        // instructions sysvar describes the instructions around this one.
        require!(
            get_stack_height() == TRANSACTION_LEVEL_STACK_HEIGHT,
            ExitGuardError::NotTopLevel
        );
        require_finish_later(&ctx.accounts.instructions, &plan.key())?;

        // Move the part to the executor; the plan PDA is the SPL delegate.
        let owner = plan.owner;
        let mint = plan.mint;
        let bump = [plan.bump];
        let seeds: &[&[u8]] = &[PLAN_SEED, owner.as_ref(), mint.as_ref(), &bump];
        transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.owner_input.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.executor_input.to_account_info(),
                    authority: ctx.accounts.plan.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;

        let output_key = ctx.accounts.owner_output.key();
        let output_before = ctx.accounts.owner_output.amount;
        let plan = &mut ctx.accounts.plan;
        plan.pending = true;
        plan.pending_part = part_index;
        plan.pending_output = output_key;
        plan.pending_output_before = output_before;
        Ok(())
    }

    pub fn finish_part(ctx: Context<FinishPart>) -> Result<()> {
        let plan = &mut ctx.accounts.plan;
        require!(plan.pending, ExitGuardError::NoPendingSale);
        require_keys_eq!(
            ctx.accounts.owner_output.key(),
            plan.pending_output,
            ExitGuardError::WrongOutputAccount
        );
        let i = plan.pending_part as usize;
        require!(i < plan.parts.len(), ExitGuardError::InvalidPartIndex);
        require!(
            meets_min_out(
                plan.pending_output_before,
                ctx.accounts.owner_output.amount,
                plan.parts[i].min_out
            ),
            ExitGuardError::BelowLowestPrice
        );

        let amount = plan.parts[i].amount;
        plan.parts[i].executed = true;
        plan.sold = plan
            .sold
            .checked_add(amount)
            .ok_or(ExitGuardError::OverSizeLimit)?;
        plan.pending = false;
        Ok(())
    }
}

/// Parts validation used by `create_plan`.
pub fn validate_parts(size_limit: u64, parts: &[PartInput]) -> Result<()> {
    require!(size_limit > 0, ExitGuardError::InvalidParts);
    require!(
        !parts.is_empty() && parts.len() <= MAX_PARTS,
        ExitGuardError::InvalidParts
    );
    let mut total: u64 = 0;
    for p in parts {
        require!(p.amount > 0 && p.min_out > 0, ExitGuardError::InvalidParts);
        total = total
            .checked_add(p.amount)
            .ok_or(ExitGuardError::InvalidParts)?;
    }
    require!(total <= size_limit, ExitGuardError::InvalidParts);
    Ok(())
}

/// True when the output balance grew from `before` to `after` by at least `min_out`.
/// A balance that shrank never passes.
pub fn meets_min_out(before: u64, after: u64, min_out: u64) -> bool {
    match after.checked_sub(before) {
        Some(received) => received >= min_out,
        None => false,
    }
}

/// True when `data` is a call to `finish_part` and `accounts[1]` (the plan) is `plan`.
pub fn is_finish_for(program_id: &Pubkey, data: &[u8], plan_account: Option<&Pubkey>, plan: &Pubkey) -> bool {
    program_id == &crate::ID
        && data.starts_with(instruction::FinishPart::DISCRIMINATOR)
        && plan_account == Some(plan)
}

/// Fails with `MissingFinish` unless some instruction after the current one is
/// `finish_part` on the same plan.
fn require_finish_later(instructions: &AccountInfo, plan: &Pubkey) -> Result<()> {
    let current = load_current_index_checked(instructions)? as usize;
    let mut idx = current + 1;
    loop {
        match load_instruction_at_checked(idx, instructions) {
            Ok(ix) => {
                if is_finish_for(
                    &ix.program_id,
                    &ix.data,
                    ix.accounts.get(1).map(|m| &m.pubkey),
                    plan,
                ) {
                    return Ok(());
                }
            }
            Err(_) => break,
        }
        idx += 1;
    }
    err!(ExitGuardError::MissingFinish)
}

#[derive(Accounts)]
pub struct CreatePlan<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: only its address is stored, to bind the plan to one input token mint.
    pub mint: UncheckedAccount<'info>,
    /// CHECK: only its address is stored; the token the parts must be sold for.
    pub output_mint: UncheckedAccount<'info>,
    /// CHECK: only its address is stored; the server key allowed to sell parts.
    pub executor: UncheckedAccount<'info>,
    #[account(
        init,
        payer = owner,
        space = Plan::SPACE,
        seeds = [PLAN_SEED, owner.key().as_ref(), mint.key().as_ref()],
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
        seeds = [PLAN_SEED, owner.key().as_ref(), plan.mint.as_ref()],
        bump = plan.bump,
    )]
    pub plan: Account<'info, Plan>,
}

#[derive(Accounts)]
pub struct ExecutePart<'info> {
    #[account(mut)]
    pub executor: Signer<'info>,
    #[account(
        mut,
        has_one = executor,
        seeds = [PLAN_SEED, plan.owner.as_ref(), plan.mint.as_ref()],
        bump = plan.bump,
    )]
    pub plan: Account<'info, Plan>,
    #[account(
        mut,
        constraint = owner_input.mint == plan.mint && owner_input.owner == plan.owner,
    )]
    pub owner_input: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, constraint = executor_input.mint == plan.mint)]
    pub executor_input: InterfaceAccount<'info, TokenAccount>,
    #[account(
        constraint = owner_output.mint == plan.output_mint && owner_output.owner == plan.owner,
    )]
    pub owner_output: InterfaceAccount<'info, TokenAccount>,
    #[account(address = plan.mint)]
    pub mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    /// CHECK: the instructions sysvar, checked by address.
    #[account(address = sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct FinishPart<'info> {
    pub executor: Signer<'info>,
    #[account(
        mut,
        has_one = executor,
        seeds = [PLAN_SEED, plan.owner.as_ref(), plan.mint.as_ref()],
        bump = plan.bump,
    )]
    pub plan: Account<'info, Plan>,
    pub owner_output: InterfaceAccount<'info, TokenAccount>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct PartInput {
    /// Raw input-token amount.
    pub amount: u64,
    /// Raw output-token amount the part must return at least.
    pub min_out: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Part {
    pub amount: u64,
    pub min_out: u64,
    pub executed: bool,
}

#[account]
pub struct Plan {
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub output_mint: Pubkey,
    pub executor: Pubkey,
    /// Max total raw input amount the plan may ever sell.
    pub size_limit: u64,
    /// Raw input amount sold so far.
    pub sold: u64,
    /// Unix seconds; no sale after this.
    pub expires_at: i64,
    pub bump: u8,
    pub pending: bool,
    pub pending_part: u8,
    pub pending_output: Pubkey,
    pub pending_output_before: u64,
    pub parts: Vec<Part>,
}

impl Plan {
    pub const SPACE: usize =
        8 + 32 * 4 + 8 + 8 + 8 + 1 + 1 + 1 + 32 + 8 + 4 + MAX_PARTS * (8 + 8 + 1);
}

#[error_code]
pub enum ExitGuardError {
    #[msg("The plan's parts are invalid: use 1 to 12 parts, each above zero, totalling no more than the plan size")]
    InvalidParts,
    #[msg("End date must be in the future")]
    AlreadyExpired,
    #[msg("This plan has ended")]
    PlanExpired,
    #[msg("That part does not exist in this plan")]
    InvalidPartIndex,
    #[msg("That part has already been sold")]
    PartAlreadyExecuted,
    #[msg("Sale blocked: it would sell more than the plan allows")]
    OverSizeLimit,
    #[msg("Another part is already being sold")]
    SalePending,
    #[msg("There is no part being sold to finish")]
    NoPendingSale,
    #[msg("Sale blocked: the price check step is missing from this transaction")]
    MissingFinish,
    #[msg("Sale blocked: this step must be called directly, not from another program")]
    NotTopLevel,
    #[msg("Sale blocked: the proceeds are not going to the account recorded for this sale")]
    WrongOutputAccount,
    #[msg("Sale blocked: it would pay less than your lowest price")]
    BelowLowestPrice,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(amount: u64, min_out: u64) -> PartInput {
        PartInput { amount, min_out }
    }

    #[test]
    fn min_out_is_met_at_or_above() {
        assert!(meets_min_out(100, 600, 500));
        assert!(meets_min_out(100, 601, 500));
        assert!(meets_min_out(0, u64::MAX, u64::MAX));
    }

    #[test]
    fn min_out_rejects_below_or_shrinking_balance() {
        assert!(!meets_min_out(100, 599, 500));
        assert!(!meets_min_out(100, 100, 1));
        assert!(!meets_min_out(600, 100, 0));
    }

    #[test]
    fn parts_valid() {
        assert!(validate_parts(100, &[p(50, 1), p(50, 1)]).is_ok());
        assert!(validate_parts(1000, &[p(1, 1); 12]).is_ok());
    }

    #[test]
    fn parts_invalid() {
        assert!(validate_parts(0, &[p(1, 1)]).is_err());
        assert!(validate_parts(100, &[]).is_err());
        assert!(validate_parts(1000, &[p(1, 1); 13]).is_err());
        assert!(validate_parts(100, &[p(0, 1)]).is_err());
        assert!(validate_parts(100, &[p(1, 0)]).is_err());
        assert!(validate_parts(100, &[p(60, 1), p(41, 1)]).is_err());
        assert!(validate_parts(u64::MAX, &[p(u64::MAX, 1), p(1, 1)]).is_err());
    }

    #[test]
    fn finish_detection() {
        let plan = Pubkey::new_unique();
        let other = Pubkey::new_unique();
        let d = instruction::FinishPart::DISCRIMINATOR;
        assert!(is_finish_for(&crate::ID, d, Some(&plan), &plan));
        assert!(!is_finish_for(&crate::ID, d, Some(&other), &plan));
        assert!(!is_finish_for(&crate::ID, d, None, &plan));
        assert!(!is_finish_for(&other, d, Some(&plan), &plan));
        assert!(!is_finish_for(
            &crate::ID,
            instruction::ExecutePart::DISCRIMINATOR,
            Some(&plan),
            &plan
        ));
    }

    #[test]
    fn space_fits_twelve_parts() {
        let plan = Plan {
            owner: Pubkey::default(),
            mint: Pubkey::default(),
            output_mint: Pubkey::default(),
            executor: Pubkey::default(),
            size_limit: 0,
            sold: 0,
            expires_at: 0,
            bump: 0,
            pending: false,
            pending_part: 0,
            pending_output: Pubkey::default(),
            pending_output_before: 0,
            parts: vec![
                Part {
                    amount: 0,
                    min_out: 0,
                    executed: false
                };
                MAX_PARTS
            ],
        };
        assert_eq!(8 + plan.try_to_vec().unwrap().len(), Plan::SPACE);
    }

    #[test]
    fn discriminators_match_sha256_convention() {
        // sha256("global:finish_part")[..8] etc. are what the TS client computes.
        use anchor_lang::solana_program::hash::hash;
        let d = |s: &str| hash(s.as_bytes()).to_bytes()[..8].to_vec();
        assert_eq!(instruction::CreatePlan::DISCRIMINATOR, &d("global:create_plan")[..]);
        assert_eq!(instruction::CancelPlan::DISCRIMINATOR, &d("global:cancel_plan")[..]);
        assert_eq!(instruction::ExecutePart::DISCRIMINATOR, &d("global:execute_part")[..]);
        assert_eq!(instruction::FinishPart::DISCRIMINATOR, &d("global:finish_part")[..]);
        assert_eq!(Plan::DISCRIMINATOR, &d("account:Plan")[..]);
    }
}
