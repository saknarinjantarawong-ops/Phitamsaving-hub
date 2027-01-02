export type AppRole =
  | 'president'
  | 'vice_president'
  | 'secretary'
  | 'treasurer'
  | 'accountant'
  | 'dev_manager'
  | 'loan_general'
  | 'loan_emergency'
  | 'loan_rubber_durian'
  | 'savings'
  | 'credit'

export const ALL_ROLES: AppRole[] = [
  'president',
  'vice_president',
  'secretary',
  'treasurer',
  'accountant',
  'dev_manager',
  'loan_general',
  'loan_emergency',
  'loan_rubber_durian',
  'savings',
  'credit',
]

export const ROLE_LABELS: Record<AppRole, string> = {
  president: 'ประธาน',
  vice_president: 'รองประธาน',
  secretary: 'เลขา',
  treasurer: 'เหรัญญิก',
  accountant: 'บัญชี',
  dev_manager: 'DevManager',
  loan_general: 'ฝ่ายเงินกู้สามัญ',
  loan_emergency: 'ฝ่ายเงินกู้ฉุกเฉิน',
  loan_rubber_durian: 'ฝ่ายเงินกู้ไม้ยางพารา-ทุเรียน',
  savings: 'ฝ่ายสัจจะ',
  credit: 'ฝ่ายสินเชื่อ',
}

export const EXECUTIVE_ROLES: AppRole[] = [
  'president',
  'vice_president',
  'secretary',
  'treasurer',
  'accountant',
  'dev_manager',
]

export const LOAN_OFFICER_ROLES: AppRole[] = [
  'loan_general',
  'loan_emergency',
  'loan_rubber_durian',
]

export const MEMBER_MANAGER_ROLES: AppRole[] = [
  'credit',
  'treasurer',
  'president',
  'dev_manager',
]

export interface Profile {
  id: string
  email: string
  prefix: string
  full_name: string
  nickname: string
  phone: string
  avatar_url: string
  is_active: boolean
  must_change_password?: boolean
  created_at: string
  updated_at: string
}

export interface LoanType {
  code: string
  name_th: string
  interest_rate_percent: number
  required_role: AppRole
  is_active: boolean
}

export interface BusinessDay {
  id: string
  year_be: number
  month: number
  business_date: string
  cremation_deaths: number
  cremation_fee_per_death: number
  status: 'open' | 'closed'
  interest_accrued_at: string | null
  notes: string
  created_at: string
}

export interface Member {
  id: string
  member_no: string
  prefix: string
  full_name: string
  nickname: string
  phone: string
  address: string
  national_id: string
  savings_officer_id: string | null
  monthly_savings_pledge: number
  savings_balance: number
  shares: number
  cremation_status: 'active' | 'forfeited' | 'exempt'
  cremation_forfeited_at: string | null
  cremation_forfeit_reason: string
  status: 'active' | 'resigned' | 'deceased'
  joined_date: string
  resigned_at: string | null
  notes: string
}

export type CollateralType =
  | 'savings_book'
  | 'guarantors_special'
  | 'land_title'
  | 'ns3'
  | 'vehicle_book'
  | 'other'

export interface Contract {
  id: string
  contract_no: string
  member_id: string
  loan_type_code: string
  principal_amount: number
  remaining_principal: number
  interest_rate_percent: number
  officer_id: string
  origin_business_day_id: string | null
  start_date: string
  status: 'active' | 'paid_off' | 'voided'
  source: 'request' | 'csv_import' | 'manual'
  notes: string
  void_reason: string
  requires_special_approval?: boolean
  collateral_type?: CollateralType | string | null
  collateral_ref_no?: string | null
  collateral_description?: string | null
  collateral_estimated_value?: number | null
  refinance_contract_id?: string | null
  refinance_payoff_principal?: number
  refinance_payoff_interest?: number
  net_disbursement_amount?: number | null
  refinance_settled_due_ids?: string[]
  created_at: string
  member?: Member
  loan_type?: LoanType
  officer?: Profile
}

export interface ContractTransfer {
  id: string
  contract_id: string
  from_officer_id: string | null
  to_officer_id: string
  reason: string
  transferred_by: string
  created_at: string
}

export interface MemberDebtSummary {
  member_id: string
  member_no: string
  full_name: string
  savings_balance: number
  shares: number
  status: 'active' | 'resigned' | 'deceased'
  cremation_status: 'active' | 'forfeited' | 'exempt'
  total_active_debt: number
  active_contract_count: number
  is_self_covered: boolean
}

export interface LoanInterestDue {
  id: string
  contract_id: string
  business_day_id: string | null
  period_year_be: number
  period_month: number
  principal_snapshot: number
  rate_percent: number
  amount_due: number
  status: 'unpaid' | 'paid' | 'settled' | 'voided'
  paid_payment_id: string | null
  is_brought_forward?: boolean
}

export interface LoanPayment {
  id: string
  contract_id: string
  member_id: string
  business_day_id: string
  officer_id: string
  interest_paid: number
  interest_months_paid: number
  principal_paid: number
  total_paid: number
  paid_due_ids: string[]
  payment_date: string
  status: 'active' | 'voided'
  notes: string
  void_reason: string
  created_at: string
}

export interface SavingsTransaction {
  id: string
  member_id: string
  business_day_id: string | null
  officer_id: string | null
  tx_type: 'deposit' | 'partial_withdrawal' | 'resignation_settlement' | 'opening_balance'
  amount: number
  tx_date: string
  status: 'active' | 'voided'
  notes: string
  void_reason: string
  bundle_id?: string | null
  receipt_no?: string | null
  previous_monthly_pledge?: number | null
  new_monthly_pledge?: number | null
  created_at: string
}

export interface CremationPayment {
  id: string
  member_id: string
  business_day_id: string
  officer_id: string | null
  deaths_count: number
  fee_per_death_snapshot?: number | null
  amount: number
  payment_date: string
  status: 'active' | 'voided'
  notes: string
  void_reason: string
  bundle_id?: string | null
  receipt_no?: string | null
  created_at: string
}

export interface SavingsPosBundleResult {
  receipt_no: string
  bundle_id: string
  savings_tx_id: string
  cremation_payment_id: string | null
  savings_amount: number
  cremation_amount: number
  cremation_deaths: number
  cremation_fee_per_death: number
  total_amount: number
  new_savings_balance: number
  new_shares: number
  previous_monthly_pledge: number
  new_monthly_pledge: number
  pledge_changed: boolean
}

export interface LoanRequest {
  id: string
  request_no: string
  member_id: string
  loan_type_code: string
  requested_amount: number
  assigned_officer_id: string
  guarantor_member_ids: string[]
  purpose: string
  snapshot_savings: number
  snapshot_active_debt: number
  snapshot_active_contracts: number
  snapshot_guarantee_liability: number
  requires_special_approval?: boolean
  collateral_type?: CollateralType | string | null
  collateral_ref_no?: string | null
  collateral_description?: string | null
  collateral_estimated_value?: number | null
  refinance_contract_id?: string | null
  refinance_payoff_principal?: number
  refinance_payoff_interest?: number
  net_disbursement_amount?: number | null
  status: 'pending' | 'approved' | 'rejected' | 'returned'
  created_by: string
  reviewed_by: string | null
  review_note: string
  reviewed_at: string | null
  created_contract_id: string | null
  created_at: string
}

export interface GuarantorLiability {
  guarantee_id: string
  guarantor_member_id: string
  guarantor_member_no: string
  guarantor_name: string
  contract_id: string
  contract_no: string
  loan_type_code: string
  borrower_member_id: string
  borrower_member_no: string
  borrower_name: string
  remaining_principal: number
  borrower_savings_balance: number
  borrower_total_debt: number
  is_released_by_savings: boolean
  effective_liability: number
}

export interface PartialWithdrawalRequest {
  id: string
  member_id: string
  requested_amount: number
  request_year_be: number
  status: 'pending' | 'approved' | 'rejected' | 'paid_out' | 'cancelled'
  check_savings_at_request: number
  check_debt_at_request: number
  check_guarantee_at_request: number
  note: string
  review_note: string
  requested_by: string
  approved_by: string | null
  approved_at: string | null
  paid_out_by: string | null
  paid_out_at: string | null
  created_at: string
}

export interface VoidRequest {
  id: string
  target_table: 'loan_payments' | 'savings_transactions' | 'contracts' | 'cremation_payments'
  target_id: string
  reason: string
  status: 'pending' | 'approved' | 'rejected'
  requested_by: string
  reviewed_by: string | null
  review_note: string
  reviewed_at: string | null
  created_at: string
}

export interface AuditLog {
  id: number
  actor_id: string | null
  actor_email: string | null
  action: string
  table_name: string
  record_id: string | null
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  created_at: string
}
