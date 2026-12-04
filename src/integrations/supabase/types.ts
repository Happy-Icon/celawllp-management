export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      audit_logs: {
        Row: {
          action: string
          actor: string | null
          created_at: string
          id: number
          new_data: Json | null
          old_data: Json | null
          record_id: string | null
          table_name: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          created_at?: string
          id?: never
          new_data?: Json | null
          old_data?: Json | null
          record_id?: string | null
          table_name: string
        }
        Update: {
          action?: string
          actor?: string | null
          created_at?: string
          id?: never
          new_data?: Json | null
          old_data?: Json | null
          record_id?: string | null
          table_name?: string
        }
        Relationships: []
      }
      charges: {
        Row: {
          amount: number
          category: string
          charge_date: string
          client_id: string
          court_attendance_id: string | null
          court_filing_id: string | null
          created_at: string
          created_by: string | null
          description: string
          due_date: string | null
          id: string
          matter_id: string | null
          notes: string | null
          status: Database["public"]["Enums"]["charge_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          category?: string
          charge_date?: string
          client_id: string
          court_attendance_id?: string | null
          court_filing_id?: string | null
          created_at?: string
          created_by?: string | null
          description: string
          due_date?: string | null
          id?: string
          matter_id?: string | null
          notes?: string | null
          status?: Database["public"]["Enums"]["charge_status"]
          updated_at?: string
        }
        Update: {
          amount?: number
          category?: string
          charge_date?: string
          client_id?: string
          court_attendance_id?: string | null
          court_filing_id?: string | null
          created_at?: string
          created_by?: string | null
          description?: string
          due_date?: string | null
          id?: string
          matter_id?: string | null
          notes?: string | null
          status?: Database["public"]["Enums"]["charge_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "charges_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charges_court_attendance_id_fkey"
            columns: ["court_attendance_id"]
            isOneToOne: true
            referencedRelation: "court_attendances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charges_court_filing_id_fkey"
            columns: ["court_filing_id"]
            isOneToOne: true
            referencedRelation: "court_filings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charges_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charges_matter_id_fkey"
            columns: ["matter_id"]
            isOneToOne: false
            referencedRelation: "matters"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          client_number: string | null
          client_type: string
          created_at: string
          created_by: string | null
          email: string | null
          full_name: string
          id: string
          id_number: string | null
          kra_pin: string | null
          notes: string | null
          phone: string | null
          physical_address: string | null
          postal_address: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_number?: string | null
          client_type?: string
          created_at?: string
          created_by?: string | null
          email?: string | null
          full_name: string
          id?: string
          id_number?: string | null
          kra_pin?: string | null
          notes?: string | null
          phone?: string | null
          physical_address?: string | null
          postal_address?: string | null
          updated_at?: string
        }
        Update: {
          client_number?: string | null
          client_type?: string
          created_at?: string
          created_by?: string | null
          email?: string | null
          full_name?: string
          id?: string
          id_number?: string | null
          kra_pin?: string | null
          notes?: string | null
          phone?: string | null
          physical_address?: string | null
          postal_address?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "clients_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      court_attendances: {
        Row: {
          attending_advocate: string | null
          court: string | null
          created_at: string
          created_by: string | null
          fee: number
          id: string
          matter_id: string
          next_date: string | null
          notes: string | null
          outcome: string | null
          purpose: string
          scheduled_at: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attending_advocate?: string | null
          court?: string | null
          created_at?: string
          created_by?: string | null
          fee?: number
          id?: string
          matter_id: string
          next_date?: string | null
          notes?: string | null
          outcome?: string | null
          purpose?: string
          scheduled_at: string
          status?: string
          updated_at?: string
        }
        Update: {
          attending_advocate?: string | null
          court?: string | null
          created_at?: string
          created_by?: string | null
          fee?: number
          id?: string
          matter_id?: string
          next_date?: string | null
          notes?: string | null
          outcome?: string | null
          purpose?: string
          scheduled_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "court_attendances_attending_advocate_fkey"
            columns: ["attending_advocate"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "court_attendances_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "court_attendances_matter_id_fkey"
            columns: ["matter_id"]
            isOneToOne: false
            referencedRelation: "matters"
            referencedColumns: ["id"]
          },
        ]
      }
      court_filings: {
        Row: {
          created_at: string
          created_by: string | null
          description: string
          fee: number
          filed_on: string
          id: string
          matter_id: string
          notes: string | null
          receipt_mime: string | null
          receipt_path: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          description: string
          fee?: number
          filed_on?: string
          id?: string
          matter_id: string
          notes?: string | null
          receipt_mime?: string | null
          receipt_path?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string
          fee?: number
          filed_on?: string
          id?: string
          matter_id?: string
          notes?: string | null
          receipt_mime?: string | null
          receipt_path?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "court_filings_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "court_filings_matter_id_fkey"
            columns: ["matter_id"]
            isOneToOne: false
            referencedRelation: "matters"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          category: string
          client_id: string | null
          created_at: string
          id: string
          matter_id: string | null
          mime_type: string | null
          name: string
          size_bytes: number | null
          storage_path: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          category?: string
          client_id?: string | null
          created_at?: string
          id?: string
          matter_id?: string | null
          mime_type?: string | null
          name: string
          size_bytes?: number | null
          storage_path: string
          uploaded_by?: string | null
        }
        Update: {
          category?: string
          client_id?: string | null
          created_at?: string
          id?: string
          matter_id?: string | null
          mime_type?: string | null
          name?: string
          size_bytes?: number | null
          storage_path?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_matter_id_fkey"
            columns: ["matter_id"]
            isOneToOne: false
            referencedRelation: "matters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      land_transactions: {
        Row: {
          acreage: number | null
          consideration: number | null
          counterparty: string | null
          county: string | null
          created_at: string
          id: string
          location: string | null
          matter_id: string
          notes: string | null
          parcel_number: string | null
          title_issued_on: string | null
          title_status: string
          transaction_type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          acreage?: number | null
          consideration?: number | null
          counterparty?: string | null
          county?: string | null
          created_at?: string
          id?: string
          location?: string | null
          matter_id: string
          notes?: string | null
          parcel_number?: string | null
          title_issued_on?: string | null
          title_status?: string
          transaction_type?: string
          updated_at?: string
        }
        Update: {
          acreage?: number | null
          consideration?: number | null
          counterparty?: string | null
          county?: string | null
          created_at?: string
          id?: string
          location?: string | null
          matter_id?: string
          notes?: string | null
          parcel_number?: string | null
          title_issued_on?: string | null
          title_status?: string
          transaction_type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "land_transactions_matter_id_fkey"
            columns: ["matter_id"]
            isOneToOne: true
            referencedRelation: "matters"
            referencedColumns: ["id"]
          },
        ]
      }
      litigation_matters: {
        Row: {
          case_category: string | null
          case_number: string | null
          client_role: string | null
          court: string | null
          court_station: string | null
          created_at: string
          filed_on: string | null
          id: string
          judge: string | null
          matter_id: string
          notes: string | null
          opposing_advocate: string | null
          opposing_party: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          case_category?: string | null
          case_number?: string | null
          client_role?: string | null
          court?: string | null
          court_station?: string | null
          created_at?: string
          filed_on?: string | null
          id?: string
          judge?: string | null
          matter_id: string
          notes?: string | null
          opposing_advocate?: string | null
          opposing_party?: string | null
          updated_at?: string
        }
        Update: {
          case_category?: string | null
          case_number?: string | null
          client_role?: string | null
          court?: string | null
          court_station?: string | null
          created_at?: string
          filed_on?: string | null
          id?: string
          judge?: string | null
          matter_id?: string
          notes?: string | null
          opposing_advocate?: string | null
          opposing_party?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "litigation_matters_matter_id_fkey"
            columns: ["matter_id"]
            isOneToOne: true
            referencedRelation: "matters"
            referencedColumns: ["id"]
          },
        ]
      }
      matters: {
        Row: {
          client_id: string
          closed_on: string | null
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          matter_number: string | null
          matter_type: Database["public"]["Enums"]["matter_type"]
          opened_on: string
          responsible_advocate: string | null
          status: Database["public"]["Enums"]["matter_status"]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          closed_on?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          matter_number?: string | null
          matter_type: Database["public"]["Enums"]["matter_type"]
          opened_on?: string
          responsible_advocate?: string | null
          status?: Database["public"]["Enums"]["matter_status"]
          title: string
          updated_at?: string
        }
        Update: {
          client_id?: string
          closed_on?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          matter_number?: string | null
          matter_type?: Database["public"]["Enums"]["matter_type"]
          opened_on?: string
          responsible_advocate?: string | null
          status?: Database["public"]["Enums"]["matter_status"]
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "matters_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "matters_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "matters_responsible_advocate_fkey"
            columns: ["responsible_advocate"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_allocations: {
        Row: {
          amount: number
          charge_id: string
          created_at: string
          id: string
          payment_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          charge_id: string
          created_at?: string
          id?: string
          payment_id: string
        }
        Update: {
          amount?: number
          charge_id?: string
          created_at?: string
          id?: string
          payment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_allocations_charge_id_fkey"
            columns: ["charge_id"]
            isOneToOne: false
            referencedRelation: "charge_balances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_charge_id_fkey"
            columns: ["charge_id"]
            isOneToOne: false
            referencedRelation: "charges"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          client_id: string
          created_at: string
          created_by: string | null
          evidence_mime: string | null
          evidence_path: string | null
          id: string
          matter_id: string | null
          method: string
          notes: string | null
          paid_on: string
          receipt_number: string | null
          reference: string | null
          request_id: string | null
          updated_at: string
          verification_status: string
          verified_at: string | null
          verified_by: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          client_id: string
          created_at?: string
          created_by?: string | null
          evidence_mime?: string | null
          evidence_path?: string | null
          id?: string
          matter_id?: string | null
          method?: string
          notes?: string | null
          paid_on?: string
          receipt_number?: string | null
          reference?: string | null
          request_id?: string | null
          updated_at?: string
          verification_status?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Update: {
          amount?: number
          client_id?: string
          created_at?: string
          created_by?: string | null
          evidence_mime?: string | null
          evidence_path?: string | null
          id?: string
          matter_id?: string | null
          method?: string
          notes?: string | null
          paid_on?: string
          receipt_number?: string | null
          reference?: string | null
          request_id?: string | null
          updated_at?: string
          verification_status?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_matter_id_fkey"
            columns: ["matter_id"]
            isOneToOne: false
            referencedRelation: "matters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_verified_by_fkey"
            columns: ["verified_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          email: string
          full_name: string
          id: string
          is_active: boolean
          phone: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string
          full_name?: string
          id: string
          is_active?: boolean
          phone?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          is_active?: boolean
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      reminder_history: {
        Row: {
          action: string
          created_at: string
          id: string
          note: string | null
          performed_by: string | null
          reminder_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          id?: string
          note?: string | null
          performed_by?: string | null
          reminder_id: string
        }
        Update: {
          action?: string
          created_at?: string
          id?: string
          note?: string | null
          performed_by?: string | null
          reminder_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reminder_history_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reminder_history_reminder_id_fkey"
            columns: ["reminder_id"]
            isOneToOne: false
            referencedRelation: "reminder_schedules"
            referencedColumns: ["id"]
          },
        ]
      }
      reminder_schedules: {
        Row: {
          assigned_to: string | null
          client_id: string | null
          created_at: string
          created_by: string | null
          details: string | null
          due_at: string
          id: string
          matter_id: string | null
          recurrence: string
          status: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          client_id?: string | null
          created_at?: string
          created_by?: string | null
          details?: string | null
          due_at: string
          id?: string
          matter_id?: string | null
          recurrence?: string
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          client_id?: string | null
          created_at?: string
          created_by?: string | null
          details?: string | null
          due_at?: string
          id?: string
          matter_id?: string | null
          recurrence?: string
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reminder_schedules_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reminder_schedules_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reminder_schedules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reminder_schedules_matter_id_fkey"
            columns: ["matter_id"]
            isOneToOne: false
            referencedRelation: "matters"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      charge_balances: {
        Row: {
          amount: number | null
          amount_paid: number | null
          balance: number | null
          category: string | null
          charge_date: string | null
          client_id: string | null
          court_attendance_id: string | null
          court_filing_id: string | null
          created_at: string | null
          created_by: string | null
          description: string | null
          due_date: string | null
          id: string | null
          is_overdue: boolean | null
          matter_id: string | null
          notes: string | null
          status: Database["public"]["Enums"]["charge_status"] | null
          updated_at: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "charges_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charges_court_attendance_id_fkey"
            columns: ["court_attendance_id"]
            isOneToOne: true
            referencedRelation: "court_attendances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charges_court_filing_id_fkey"
            columns: ["court_filing_id"]
            isOneToOne: true
            referencedRelation: "court_filings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charges_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charges_matter_id_fkey"
            columns: ["matter_id"]
            isOneToOne: false
            referencedRelation: "matters"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      dashboard_stats: { Args: Record<PropertyKey, never>; Returns: Json }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_firm_member: { Args: { _user_id: string }; Returns: boolean }
      record_charge_payment: {
        Args: {
          _amount: number
          _charge_id: string
          _client_id: string
          _evidence_mime: string
          _evidence_path: string
          _matter_id: string
          _method: string
          _notes: string
          _paid_on: string
          _reference: string
          _request_id: string
        }
        Returns: Json
      }
      record_payment: {
        Args: {
          _amount: number
          _client_id: string
          _evidence_mime: string
          _evidence_path: string
          _matter_id: string
          _method: string
          _notes: string
          _paid_on: string
          _reference: string
          _request_id: string
        }
        Returns: Json
      }
      refresh_charge_status: { Args: { _charge: string }; Returns: undefined }
    }
    Enums: {
      app_role: "admin" | "advocate" | "staff"
      charge_status: "pending" | "partially_paid" | "paid" | "cancelled"
      matter_status: "pending" | "in_progress" | "completed" | "cancelled"
      matter_type: "land" | "litigation"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "advocate", "staff"],
      charge_status: ["pending", "partially_paid", "paid", "cancelled"],
      matter_status: ["pending", "in_progress", "completed", "cancelled"],
      matter_type: ["land", "litigation"],
    },
  },
} as const
