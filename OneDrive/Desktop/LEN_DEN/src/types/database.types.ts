export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type TransactionType = 'lent' | 'borrowed'
export type ReminderStatus = 'pending' | 'processing' | 'sent' | 'completed' | 'failed' | 'cancelled'
export type PersonalFinanceEntryType = 'income' | 'expense'
export type PersonalFinanceRecurrenceFrequency = 'weekly' | 'monthly' | 'yearly'

export type PersonalFinanceEntry = {
  id: string
  user_id: string
  entry_type: PersonalFinanceEntryType
  title: string
  source: string | null
  amount: number
  category: string
  entry_date: string
  payment_method: string
  description: string | null
  recurring_rule_id: string | null
  occurrence_date: string | null
  idempotency_key: string
  created_at: string
  updated_at: string
}

export type PersonalFinanceRecurringRule = {
  id: string
  user_id: string
  entry_type: PersonalFinanceEntryType
  title: string
  source: string | null
  amount: number
  category: string
  payment_method: string
  description: string | null
  frequency: PersonalFinanceRecurrenceFrequency
  starts_on: string
  next_occurrence: string
  ends_on: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

export type PersonalFinanceBudget = {
  id: string
  user_id: string
  category: string
  month_start: string
  amount: number
  created_at: string
  updated_at: string
}

export type SavingsGoal = {
  id: string
  user_id: string
  name: string
  target_amount: number
  target_date: string | null
  created_at: string
  updated_at: string
}

export type SavingsGoalContribution = {
  id: string
  user_id: string
  goal_id: string
  amount: number
  contribution_date: string
  notes: string | null
  idempotency_key: string
  created_at: string
  updated_at: string
}

type Table<Row, Insert, Update> = {
  Row: Row
  Insert: Insert
  Update: Update
  Relationships: []
}

export type Profile = {
  id: string
  full_name: string
  phone: string | null
  avatar_url: string | null
  created_at: string
  updated_at: string
}

export type Database = {
  public: {
    Tables: {
      profiles: Table<
        Profile,
        Pick<Profile, 'id' | 'full_name'> & Partial<Omit<Profile, 'id' | 'full_name'>>,
        Partial<Omit<Profile, 'created_at'>>
      >
      people: Table<
        {
          id: string
          user_id: string
          full_name: string
          phone: string | null
          address: string | null
          notes: string | null
          created_at: string
          updated_at: string
        },
        {
          id?: string
          user_id: string
          full_name: string
          phone?: string | null
          address?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        },
        {
          full_name?: string
          phone?: string | null
          address?: string | null
          notes?: string | null
          updated_at?: string
        }
      >
      transactions: Table<
        {
          id: string
          user_id: string
          person_id: string
          transaction_type: TransactionType
          amount: number
          description: string
          transaction_date: string
          due_date: string | null
          notes: string | null
          created_at: string
          updated_at: string
        },
        {
          id?: string
          user_id: string
          person_id: string
          transaction_type: TransactionType
          amount: number
          description: string
          transaction_date?: string
          due_date?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        },
        {
          person_id?: string
          transaction_type?: TransactionType
          amount?: number
          description?: string
          transaction_date?: string
          due_date?: string | null
          notes?: string | null
          updated_at?: string
        }
      >
      payments: Table<
        {
          id: string
          user_id: string
          transaction_id: string
          payment_amount: number
          payment_date: string
          payment_method: string
          reference_number: string | null
          receipt_number: string
          idempotency_key: string
          notes: string | null
          created_at: string
        },
        {
          id?: string
          user_id: string
          transaction_id: string
          payment_amount: number
          payment_date?: string
          payment_method: string
          reference_number?: string | null
          receipt_number?: string
          idempotency_key?: string
          notes?: string | null
          created_at?: string
        },
        {
          payment_amount?: number
          payment_date?: string
          payment_method?: string
          reference_number?: string | null
          notes?: string | null
        }
      >
      payment_audit: Table<
        {
          id: string
          payment_id: string
          user_id: string
          actor_user_id: string | null
          action: 'insert' | 'update' | 'delete'
          old_record: Json | null
          new_record: Json | null
          created_at: string
        },
        never,
        never
      >
      reminders: Table<
        {
          id: string
          user_id: string
          person_id: string
          transaction_id: string
          reminder_date: string
          reminder_time: string
          timezone: string
          scheduled_at: string
          channel: 'whatsapp' | 'manual_whatsapp'
          language: 'en' | 'ne'
          delivery_status: 'scheduled' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'manual_initiated' | 'cancelled'
          attempt_count: number
          last_attempt_at: string | null
          last_error: string | null
          sent_at: string | null
          rule_id: string | null
          idempotency_key: string
          message: string
          notes: string | null
          status: ReminderStatus
          created_at: string
          updated_at: string
        },
        {
          id?: string
          user_id: string
          person_id: string
          transaction_id: string
          reminder_date: string
          reminder_time: string
          timezone?: string
          scheduled_at: string
          channel: 'whatsapp' | 'manual_whatsapp'
          language?: 'en' | 'ne'
          delivery_status?: 'scheduled' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'manual_initiated' | 'cancelled'
          attempt_count?: number
          last_attempt_at?: string | null
          last_error?: string | null
          sent_at?: string | null
          rule_id?: string | null
          idempotency_key?: string
          message: string
          notes?: string | null
          status?: ReminderStatus
          created_at?: string
          updated_at?: string
        },
        {
          person_id?: string
          transaction_id?: string
          reminder_date?: string
          reminder_time?: string
          timezone?: string
          scheduled_at?: string
          channel?: 'whatsapp' | 'manual_whatsapp'
          language?: 'en' | 'ne'
          delivery_status?: 'scheduled' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'manual_initiated' | 'cancelled'
          attempt_count?: number
          last_attempt_at?: string | null
          last_error?: string | null
          sent_at?: string | null
          rule_id?: string | null
          message?: string
          notes?: string | null
          status?: ReminderStatus
          updated_at?: string
        }
      >
      user_settings: Table<
        {
          id: string
          user_id: string
          currency: string
          language: string
          timezone: string
          created_at: string
          updated_at: string
        },
        {
          id?: string
          user_id: string
          currency?: string
          language?: string
          timezone?: string
          created_at?: string
          updated_at?: string
        },
        {
          currency?: string
          language?: string
          timezone?: string
          updated_at?: string
        }
      >
      reminder_rules: Table<
        {
          id: string
          user_id: string
          days_from_due: number
          reminder_time: string
          timezone: string
          language: 'en' | 'ne'
          channel: 'whatsapp' | 'manual_whatsapp'
          enabled: boolean
          created_at: string
          updated_at: string
        },
        {
          id?: string
          user_id: string
          days_from_due: number
          reminder_time?: string
          timezone?: string
          language?: 'en' | 'ne'
          channel?: 'whatsapp' | 'manual_whatsapp'
          enabled?: boolean
          created_at?: string
          updated_at?: string
        },
        {
          days_from_due?: number
          reminder_time?: string
          timezone?: string
          language?: 'en' | 'ne'
          channel?: 'whatsapp' | 'manual_whatsapp'
          enabled?: boolean
          updated_at?: string
        }
      >
      person_reminder_preferences: Table<
        {
          user_id: string
          person_id: string
          whatsapp_opted_out: boolean
          automatic_reminders_enabled: boolean
          updated_at: string
        },
        {
          user_id: string
          person_id: string
          whatsapp_opted_out?: boolean
          automatic_reminders_enabled?: boolean
          updated_at?: string
        },
        {
          whatsapp_opted_out?: boolean
          automatic_reminders_enabled?: boolean
          updated_at?: string
        }
      >
      transaction_reminder_preferences: Table<
        {
          user_id: string
          transaction_id: string
          automatic_reminders_enabled: boolean
          updated_at: string
        },
        {
          user_id: string
          transaction_id: string
          automatic_reminders_enabled?: boolean
          updated_at?: string
        },
        {
          automatic_reminders_enabled?: boolean
          updated_at?: string
        }
      >
      message_history: Table<
        {
          id: string
          user_id: string
          person_id: string
          transaction_id: string | null
          payment_id: string | null
          reminder_id: string | null
          message_type: 'money_lent' | 'money_borrowed' | 'payment_received' | 'payment_paid' | 'upcoming_reminder' | 'overdue_reminder'
          message_content: string
          recipient_phone: string
          delivery_status: 'draft' | 'scheduled' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'cancelled' | 'manual_initiated'
          api_message_id: string | null
          failure_reason: string | null
          attempt_count: number
          idempotency_key: string
          sent_at: string | null
          delivered_at: string | null
          read_at: string | null
          created_at: string
        },
        {
          id?: string
          user_id: string
          person_id: string
          transaction_id?: string | null
          payment_id?: string | null
          reminder_id?: string | null
          message_type: 'money_lent' | 'money_borrowed' | 'payment_received' | 'payment_paid' | 'upcoming_reminder' | 'overdue_reminder'
          message_content: string
          recipient_phone: string
          delivery_status?: 'draft' | 'scheduled' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'cancelled' | 'manual_initiated'
          api_message_id?: string | null
          failure_reason?: string | null
          attempt_count?: number
          idempotency_key: string
          sent_at?: string | null
          delivered_at?: string | null
          read_at?: string | null
          created_at?: string
        },
        never
      >
      sync_tombstones: Table<
        {
          id: string
          user_id: string
          table_name: string
          record_id: string
          deleted_at: string
        },
        never,
        never
      >
      personal_finance_entries: Table<
        PersonalFinanceEntry,
        Pick<PersonalFinanceEntry, 'user_id' | 'entry_type' | 'title' | 'amount' | 'category'> &
          Partial<Omit<PersonalFinanceEntry, 'id' | 'user_id' | 'entry_type' | 'title' | 'amount' | 'category'>>,
        Partial<Omit<PersonalFinanceEntry, 'id' | 'user_id' | 'created_at'>>
      >
      personal_finance_recurring_rules: Table<
        PersonalFinanceRecurringRule,
        Pick<PersonalFinanceRecurringRule, 'user_id' | 'entry_type' | 'title' | 'amount' | 'category' | 'frequency' | 'starts_on' | 'next_occurrence'> &
          Partial<Omit<PersonalFinanceRecurringRule, 'id' | 'user_id' | 'entry_type' | 'title' | 'amount' | 'category' | 'frequency' | 'starts_on' | 'next_occurrence'>>,
        Partial<Omit<PersonalFinanceRecurringRule, 'id' | 'user_id' | 'created_at'>>
      >
      personal_finance_budgets: Table<
        PersonalFinanceBudget,
        Pick<PersonalFinanceBudget, 'user_id' | 'category' | 'month_start' | 'amount'> &
          Partial<Omit<PersonalFinanceBudget, 'id' | 'user_id' | 'category' | 'month_start' | 'amount'>>,
        Partial<Omit<PersonalFinanceBudget, 'id' | 'user_id' | 'created_at'>>
      >
      savings_goals: Table<
        SavingsGoal,
        Pick<SavingsGoal, 'user_id' | 'name' | 'target_amount'> &
          Partial<Omit<SavingsGoal, 'id' | 'user_id' | 'name' | 'target_amount'>>,
        Partial<Omit<SavingsGoal, 'id' | 'user_id' | 'created_at'>>
      >
      savings_goal_contributions: Table<
        SavingsGoalContribution,
        Pick<SavingsGoalContribution, 'user_id' | 'goal_id' | 'amount'> &
          Partial<Omit<SavingsGoalContribution, 'id' | 'user_id' | 'goal_id' | 'amount'>>,
        Partial<Omit<SavingsGoalContribution, 'id' | 'user_id' | 'created_at'>>
      >
    }
    Views: Record<string, never>
    Functions: {
      get_people_summaries: {
        Args: {
          p_search?: string
          p_activity?: string
          p_sort?: string
          p_page?: number
          p_page_size?: number
          p_person_id?: string | null
        }
        Returns: Array<{
          id: string
          user_id: string
          full_name: string
          phone: string | null
          address: string | null
          notes: string | null
          created_at: string
          updated_at: string
          total_lent: number
          total_borrowed: number
          total_received: number
          total_paid: number
          remaining_receivable: number
          remaining_payable: number
          last_transaction_date: string | null
          total_count: number
        }>
      }
      get_people_dashboard_summary: {
        Args: Record<string, never>
        Returns: Array<{
          total_people: number
          people_with_receivable: number
          people_with_payable: number
          recent_person_id: string | null
          recent_person_full_name: string | null
          recent_person_phone: string | null
          recent_person_created_at: string | null
        }>
      }
      get_person_payments: {
        Args: {
          p_person_id: string
          p_page?: number
          p_page_size?: number
        }
        Returns: Array<{
          id: string
          transaction_id: string
          transaction_type: TransactionType
          description: string
          payment_amount: number
          payment_date: string
          payment_method: string
          notes: string | null
          created_at: string
          total_count: number
        }>
      }
      create_payment: {
        Args: {
          p_transaction_id: string
          p_payment_amount: number
          p_payment_date: string
          p_payment_method: string
          p_reference_number?: string | null
          p_notes?: string | null
          p_idempotency_key?: string | null
        }
        Returns: string
      }
      update_payment: {
        Args: {
          p_payment_id: string
          p_payment_amount: number
          p_payment_date: string
          p_payment_method: string
          p_reference_number?: string | null
          p_notes?: string | null
        }
        Returns: string
      }
      delete_payment: {
        Args: { p_payment_id: string }
        Returns: string
      }
      delete_sync_record: {
        Args: { p_table_name: string; p_record_id: string }
        Returns: boolean
      }
      delete_personal_finance_sync_record: {
        Args: { p_table_name: string; p_record_id: string }
        Returns: boolean
      }
      generate_due_personal_finance_entries: {
        Args: { p_until?: string }
        Returns: number
      }
      sync_update_payment: {
        Args: {
          p_payment_id: string
          p_expected: Json
          p_payment_amount: number
          p_payment_date: string
          p_payment_method: string
          p_reference_number: string | null
          p_notes: string | null
        }
        Returns: string
      }
      create_payment_with_id: {
        Args: {
          p_payment_id: string
          p_transaction_id: string
          p_payment_amount: number
          p_payment_date: string
          p_payment_method: string
          p_reference_number: string | null
          p_notes: string | null
          p_idempotency_key: string
        }
        Returns: string
      }
      sync_message_history: {
        Args: {
          p_id: string
          p_person_id: string
          p_transaction_id: string | null
          p_payment_id: string | null
          p_reminder_id: string | null
          p_message_type: string
          p_message_content: string
          p_recipient_phone: string
          p_delivery_status: string
          p_api_message_id: string | null
          p_failure_reason: string | null
          p_attempt_count: number
          p_idempotency_key: string
          p_sent_at: string | null
          p_delivered_at: string | null
          p_read_at: string | null
          p_created_at: string
        }
        Returns: string
      }
      record_sync_conflict_resolution: {
        Args: {
          p_table_name: string
          p_record_id: string
          p_resolution: 'local' | 'server'
          p_local_snapshot: Json
          p_server_snapshot: Json
        }
        Returns: string
      }
      get_payment_history: {
        Args: {
          p_person_id?: string | null
          p_transaction_id?: string | null
          p_search?: string
          p_date_from?: string | null
          p_date_to?: string | null
          p_payment_method?: string | null
          p_sort?: string
          p_page?: number
          p_page_size?: number
          p_payment_id?: string | null
        }
        Returns: Array<{
          id: string
          transaction_id: string
          person_id: string
          transaction_type: TransactionType
          description: string
          person_name: string
          phone: string | null
          original_amount: number
          payment_amount: number
          payment_date: string
          transaction_date: string
          payment_method: string
          reference_number: string | null
          receipt_number: string
          notes: string | null
          previous_paid: number
          total_paid_after: number
          remaining_balance: number
          created_at: string
          total_count: number
        }>
      }
      get_payment_receipt: {
        Args: { p_payment_id: string }
        Returns: Array<{
          id: string
          transaction_id: string
          person_id: string
          transaction_type: TransactionType
          description: string
          person_name: string
          phone: string | null
          original_amount: number
          payment_amount: number
          payment_date: string
          transaction_date: string
          payment_method: string
          reference_number: string | null
          receipt_number: string
          notes: string | null
          previous_paid: number
          total_paid_after: number
          remaining_balance: number
          created_at: string
        }>
      }
      get_managed_transactions: {
        Args: {
          p_type?: TransactionType | null
          p_status?: string
          p_search?: string
          p_date_from?: string | null
          p_date_to?: string | null
          p_person_id?: string | null
          p_amount_min?: number | null
          p_amount_max?: number | null
          p_sort?: string
          p_page?: number
          p_page_size?: number
        }
        Returns: Array<{
          id: string
          user_id: string
          person_id: string
          transaction_type: TransactionType
          amount: number
          description: string
          transaction_date: string
          due_date: string | null
          notes: string | null
          created_at: string
          person_name: string
          phone: string | null
          amount_repaid: number
          remaining_balance: number
          status: string
          total_count: number
        }>
      }
      get_transaction_management_summary: {
        Args: {
          p_type: TransactionType
        }
        Returns: Array<{
          total_amount: number
          total_repaid: number
          total_outstanding: number
          transaction_count: number
          overdue_count: number
        }>
      }
      log_manual_whatsapp_message: {
        Args: {
          p_person_id: string
          p_transaction_id: string
          p_payment_id: string | null
          p_reminder_id: string | null
          p_message_type: string
          p_message_content: string
          p_recipient_phone: string
          p_idempotency_key: string
        }
        Returns: string
      }
    }
    Enums: {
      transaction_type: TransactionType
      reminder_status: ReminderStatus
      personal_finance_entry_type: PersonalFinanceEntryType
      personal_finance_recurrence_frequency: PersonalFinanceRecurrenceFrequency
    }
    CompositeTypes: Record<string, never>
  }
}
