export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "14.18";
  };
  public: {
    Tables: {
      app_settings: {
        Row: {
          key: string;
          updated_at: string;
          value: Json;
        };
        Insert: {
          key: string;
          updated_at?: string;
          value: Json;
        };
        Update: {
          key?: string;
          updated_at?: string;
          value?: Json;
        };
        Relationships: [];
      };
      audit_logs: {
        Row: {
          action: string;
          actor: string | null;
          created_at: string;
          id: number;
          new_data: Json | null;
          old_data: Json | null;
          record_id: string;
          table_name: string;
        };
        Insert: {
          action: string;
          actor?: string | null;
          created_at?: string;
          id?: never;
          new_data?: Json | null;
          old_data?: Json | null;
          record_id: string;
          table_name: string;
        };
        Update: {
          action?: string;
          actor?: string | null;
          created_at?: string;
          id?: never;
          new_data?: Json | null;
          old_data?: Json | null;
          record_id?: string;
          table_name?: string;
        };
        Relationships: [];
      };
      charges: {
        Row: {
          amount: number;
          category: string;
          charge_date: string;
          client_id: string;
          court_attendance_id: string | null;
          court_filing_id: string | null;
          created_at: string;
          created_by: string | null;
          description: string;
          due_date: string | null;
          id: string;
          matter_id: string | null;
          notes: string | null;
          status: Database["public"]["Enums"]["charge_status"];
          subtotal: number;
          updated_at: string;
          vat_amount: number;
          vat_applicable: boolean;
          vat_rate: number;
        };
        Insert: {
          amount: number;
          category?: string;
          charge_date?: string;
          client_id: string;
          court_attendance_id?: string | null;
          court_filing_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          description: string;
          due_date?: string | null;
          id?: string;
          matter_id?: string | null;
          notes?: string | null;
          status?: Database["public"]["Enums"]["charge_status"];
          subtotal?: number;
          updated_at?: string;
          vat_amount?: number;
          vat_applicable?: boolean;
          vat_rate?: number;
        };
        Update: {
          amount?: number;
          category?: string;
          charge_date?: string;
          client_id?: string;
          court_attendance_id?: string | null;
          court_filing_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string;
          due_date?: string | null;
          id?: string;
          matter_id?: string | null;
          notes?: string | null;
          status?: Database["public"]["Enums"]["charge_status"];
          subtotal?: number;
          updated_at?: string;
          vat_amount?: number;
          vat_applicable?: boolean;
          vat_rate?: number;
        };
        Relationships: [
          {
            foreignKeyName: "charges_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "charges_court_attendance_id_fkey";
            columns: ["court_attendance_id"];
            isOneToOne: true;
            referencedRelation: "court_attendances";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "charges_court_filing_id_fkey";
            columns: ["court_filing_id"];
            isOneToOne: true;
            referencedRelation: "court_filings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "charges_matter_id_fkey";
            columns: ["matter_id"];
            isOneToOne: false;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
      clients: {
        Row: {
          client_number: string;
          client_type: string;
          created_at: string;
          created_by: string | null;
          email: string | null;
          full_name: string;
          id: string;
          id_number: string | null;
          kra_pin: string | null;
          notes: string | null;
          phone: string | null;
          physical_address: string | null;
          postal_address: string | null;
          updated_at: string;
        };
        Insert: {
          client_number?: string;
          client_type?: string;
          created_at?: string;
          created_by?: string | null;
          email?: string | null;
          full_name: string;
          id?: string;
          id_number?: string | null;
          kra_pin?: string | null;
          notes?: string | null;
          phone?: string | null;
          physical_address?: string | null;
          postal_address?: string | null;
          updated_at?: string;
        };
        Update: {
          client_number?: string;
          client_type?: string;
          created_at?: string;
          created_by?: string | null;
          email?: string | null;
          full_name?: string;
          id?: string;
          id_number?: string | null;
          kra_pin?: string | null;
          notes?: string | null;
          phone?: string | null;
          physical_address?: string | null;
          postal_address?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      cms_attorneys: {
        Row: {
          admissions: string[];
          created_at: string;
          cv_path: string | null;
          display_order: number;
          education: string[];
          email: string;
          full_bio: string;
          full_name: string;
          id: string;
          is_published: boolean;
          phone: string | null;
          photo_path: string | null;
          role_title: string;
          short_bio: string;
          slug: string;
          specializations: string[];
          updated_at: string;
        };
        Insert: {
          admissions?: string[];
          created_at?: string;
          cv_path?: string | null;
          display_order?: number;
          education?: string[];
          email: string;
          full_bio?: string;
          full_name: string;
          id?: string;
          is_published?: boolean;
          phone?: string | null;
          photo_path?: string | null;
          role_title: string;
          short_bio?: string;
          slug: string;
          specializations?: string[];
          updated_at?: string;
        };
        Update: {
          admissions?: string[];
          created_at?: string;
          cv_path?: string | null;
          display_order?: number;
          education?: string[];
          email?: string;
          full_bio?: string;
          full_name?: string;
          id?: string;
          is_published?: boolean;
          phone?: string | null;
          photo_path?: string | null;
          role_title?: string;
          short_bio?: string;
          slug?: string;
          specializations?: string[];
          updated_at?: string;
        };
        Relationships: [];
      };
      cms_posts: {
        Row: {
          author_id: string | null;
          category: string;
          content_md: string;
          cover_image_path: string | null;
          created_at: string;
          created_by: string | null;
          excerpt: string;
          id: string;
          published_at: string | null;
          slug: string;
          status: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          author_id?: string | null;
          category?: string;
          content_md?: string;
          cover_image_path?: string | null;
          created_at?: string;
          created_by?: string | null;
          excerpt?: string;
          id?: string;
          published_at?: string | null;
          slug: string;
          status?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          author_id?: string | null;
          category?: string;
          content_md?: string;
          cover_image_path?: string | null;
          created_at?: string;
          created_by?: string | null;
          excerpt?: string;
          id?: string;
          published_at?: string | null;
          slug?: string;
          status?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "cms_posts_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "cms_attorneys";
            referencedColumns: ["id"];
          },
        ];
      };
      consultations: {
        Row: {
          assigned_advocate: string | null;
          client_email: string;
          client_name: string;
          client_phone: string;
          confirmation_sent_at: string | null;
          confirmed_at: string | null;
          converted_client_id: string | null;
          converted_matter_id: string | null;
          created_at: string;
          google_meet_url: string | null;
          id: string;
          notes: string | null;
          practice_area: Database["public"]["Enums"]["matter_type"];
          practice_area_label: string | null;
          preferred_date: string;
          preferred_time: string;
          reminder_sent_at: string | null;
          status: Database["public"]["Enums"]["consultation_status"];
          updated_at: string;
        };
        Insert: {
          assigned_advocate?: string | null;
          client_email: string;
          client_name: string;
          client_phone: string;
          confirmation_sent_at?: string | null;
          confirmed_at?: string | null;
          converted_client_id?: string | null;
          converted_matter_id?: string | null;
          created_at?: string;
          google_meet_url?: string | null;
          id?: string;
          notes?: string | null;
          practice_area?: Database["public"]["Enums"]["matter_type"];
          practice_area_label?: string | null;
          preferred_date: string;
          preferred_time: string;
          reminder_sent_at?: string | null;
          status?: Database["public"]["Enums"]["consultation_status"];
          updated_at?: string;
        };
        Update: {
          assigned_advocate?: string | null;
          client_email?: string;
          client_name?: string;
          client_phone?: string;
          confirmation_sent_at?: string | null;
          confirmed_at?: string | null;
          converted_client_id?: string | null;
          converted_matter_id?: string | null;
          created_at?: string;
          google_meet_url?: string | null;
          id?: string;
          notes?: string | null;
          practice_area?: Database["public"]["Enums"]["matter_type"];
          practice_area_label?: string | null;
          preferred_date?: string;
          preferred_time?: string;
          reminder_sent_at?: string | null;
          status?: Database["public"]["Enums"]["consultation_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "consultations_assigned_advocate_fkey";
            columns: ["assigned_advocate"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "consultations_converted_client_id_fkey";
            columns: ["converted_client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "consultations_converted_matter_id_fkey";
            columns: ["converted_matter_id"];
            isOneToOne: false;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
      court_attendances: {
        Row: {
          attending_advocate: string | null;
          court: string | null;
          created_at: string;
          created_by: string | null;
          fee: number;
          id: string;
          matter_id: string;
          next_date: string | null;
          notes: string | null;
          outcome: string | null;
          purpose: string;
          reminder_lead_hours: number;
          reminder_sent_at: string | null;
          scheduled_at: string;
          status: string;
          updated_at: string;
          venue: string | null;
        };
        Insert: {
          attending_advocate?: string | null;
          court?: string | null;
          created_at?: string;
          created_by?: string | null;
          fee?: number;
          id?: string;
          matter_id: string | null;
          next_date?: string | null;
          notes?: string | null;
          outcome?: string | null;
          purpose: string;
          reminder_lead_hours?: number;
          reminder_sent_at?: string | null;
          scheduled_at: string;
          status?: string;
          updated_at?: string;
          venue?: string | null;
        };
        Update: {
          attending_advocate?: string | null;
          court?: string | null;
          created_at?: string;
          created_by?: string | null;
          fee?: number;
          id?: string;
          matter_id?: string;
          next_date?: string | null;
          notes?: string | null;
          outcome?: string | null;
          purpose?: string;
          reminder_lead_hours?: number;
          reminder_sent_at?: string | null;
          scheduled_at?: string;
          status?: string;
          updated_at?: string;
          venue?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "court_attendances_attending_advocate_fkey";
            columns: ["attending_advocate"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "court_attendances_matter_id_fkey";
            columns: ["matter_id"];
            isOneToOne: false;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
      court_filings: {
        Row: {
          created_at: string;
          created_by: string | null;
          description: string;
          fee: number;
          filed_on: string;
          id: string;
          matter_id: string;
          notes: string | null;
          receipt_mime: string | null;
          receipt_path: string | null;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          description: string;
          fee?: number;
          filed_on?: string;
          id?: string;
          matter_id: string | null;
          notes?: string | null;
          receipt_mime?: string | null;
          receipt_path?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          description?: string;
          fee?: number;
          filed_on?: string;
          id?: string;
          matter_id?: string;
          notes?: string | null;
          receipt_mime?: string | null;
          receipt_path?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "court_filings_matter_id_fkey";
            columns: ["matter_id"];
            isOneToOne: false;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
      documents: {
        Row: {
          category: string;
          client_id: string | null;
          created_at: string;
          id: string;
          matter_id: string | null;
          mime_type: string | null;
          name: string;
          size_bytes: number | null;
          storage_path: string;
          uploaded_by: string | null;
        };
        Insert: {
          category?: string;
          client_id?: string | null;
          created_at?: string;
          id?: string;
          matter_id?: string | null;
          mime_type?: string | null;
          name: string;
          size_bytes?: number | null;
          storage_path: string;
          uploaded_by?: string | null;
        };
        Update: {
          category?: string;
          client_id?: string | null;
          created_at?: string;
          id?: string;
          matter_id?: string | null;
          mime_type?: string | null;
          name?: string;
          size_bytes?: number | null;
          storage_path?: string;
          uploaded_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "documents_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_matter_id_fkey";
            columns: ["matter_id"];
            isOneToOne: false;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
      google_calendar_connections: {
        Row: {
          access_token_enc: string;
          calendar_id: string;
          calendar_summary: string;
          created_at: string;
          google_email: string;
          last_error: string | null;
          last_synced_at: string | null;
          refresh_token_enc: string;
          scope: string;
          sync_enabled: boolean;
          token_expires_at: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          access_token_enc: string;
          calendar_id: string;
          calendar_summary?: string;
          created_at?: string;
          google_email: string;
          last_error?: string | null;
          last_synced_at?: string | null;
          refresh_token_enc: string;
          scope?: string;
          sync_enabled?: boolean;
          token_expires_at: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          access_token_enc?: string;
          calendar_id?: string;
          calendar_summary?: string;
          created_at?: string;
          google_email?: string;
          last_error?: string | null;
          last_synced_at?: string | null;
          refresh_token_enc?: string;
          scope?: string;
          sync_enabled?: boolean;
          token_expires_at?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "google_calendar_connections_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      google_calendar_events: {
        Row: {
          created_at: string;
          entity_id: string;
          entity_type: string;
          google_calendar_id: string;
          google_event_id: string;
          google_meet_url: string | null;
          id: string;
          include_client_invite: boolean;
          last_synced_at: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          entity_id: string;
          entity_type: string;
          google_calendar_id: string;
          google_event_id: string;
          google_meet_url?: string | null;
          id?: string;
          include_client_invite?: boolean;
          last_synced_at?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          entity_id?: string;
          entity_type?: string;
          google_calendar_id?: string;
          google_event_id?: string;
          google_meet_url?: string | null;
          id?: string;
          include_client_invite?: boolean;
          last_synced_at?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "google_calendar_events_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      google_oauth_states: {
        Row: {
          created_at: string;
          expires_at: string;
          redirect_uri: string;
          return_to: string;
          state: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          expires_at: string;
          redirect_uri: string;
          return_to?: string;
          state: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          expires_at?: string;
          redirect_uri?: string;
          return_to?: string;
          state?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "google_oauth_states_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      land_transactions: {
        Row: {
          acreage: string | null;
          consideration: number | null;
          counterparty: string | null;
          county: string | null;
          created_at: string;
          id: string;
          location: string | null;
          matter_id: string;
          parcel_number: string | null;
          title_issued_on: string | null;
          title_status: string;
          transaction_type: string;
          updated_at: string;
        };
        Insert: {
          acreage?: string | null;
          consideration?: number | null;
          counterparty?: string | null;
          county?: string | null;
          created_at?: string;
          id?: string;
          location?: string | null;
          matter_id: string | null;
          parcel_number?: string | null;
          title_issued_on?: string | null;
          title_status?: string;
          transaction_type?: string;
          updated_at?: string;
        };
        Update: {
          acreage?: string | null;
          consideration?: number | null;
          counterparty?: string | null;
          county?: string | null;
          created_at?: string;
          id?: string;
          location?: string | null;
          matter_id?: string;
          parcel_number?: string | null;
          title_issued_on?: string | null;
          title_status?: string;
          transaction_type?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "land_transactions_matter_id_fkey";
            columns: ["matter_id"];
            isOneToOne: true;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
      lawyer_availability: {
        Row: {
          advocate_id: string;
          created_at: string;
          day_of_week: number;
          end_time: string;
          id: string;
          is_active: boolean;
          start_time: string;
          updated_at: string;
        };
        Insert: {
          advocate_id: string;
          created_at?: string;
          day_of_week: number;
          end_time: string;
          id?: string;
          is_active?: boolean;
          start_time: string;
          updated_at?: string;
        };
        Update: {
          advocate_id?: string;
          created_at?: string;
          day_of_week?: number;
          end_time?: string;
          id?: string;
          is_active?: boolean;
          start_time?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "lawyer_availability_advocate_id_fkey";
            columns: ["advocate_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      litigation_matters: {
        Row: {
          case_category: string | null;
          case_number: string | null;
          client_role: string | null;
          court: string | null;
          court_station: string | null;
          created_at: string;
          filed_on: string | null;
          id: string;
          judge: string | null;
          matter_id: string;
          opposing_advocate: string | null;
          opposing_party: string | null;
          updated_at: string;
        };
        Insert: {
          case_category?: string | null;
          case_number?: string | null;
          client_role?: string | null;
          court?: string | null;
          court_station?: string | null;
          created_at?: string;
          filed_on?: string | null;
          id?: string;
          judge?: string | null;
          matter_id: string | null;
          opposing_advocate?: string | null;
          opposing_party?: string | null;
          updated_at?: string;
        };
        Update: {
          case_category?: string | null;
          case_number?: string | null;
          client_role?: string | null;
          court?: string | null;
          court_station?: string | null;
          created_at?: string;
          filed_on?: string | null;
          id?: string;
          judge?: string | null;
          matter_id?: string;
          opposing_advocate?: string | null;
          opposing_party?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "litigation_matters_matter_id_fkey";
            columns: ["matter_id"];
            isOneToOne: true;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
      matter_details: {
        Row: {
          authority_or_forum: string | null;
          counterparty: string | null;
          created_at: string;
          id: string;
          matter_id: string;
          reference_number: string | null;
          sub_category: string | null;
          summary: string | null;
          target_completion_date: string | null;
          updated_at: string;
        };
        Insert: {
          authority_or_forum?: string | null;
          counterparty?: string | null;
          created_at?: string;
          id?: string;
          matter_id: string | null;
          reference_number?: string | null;
          sub_category?: string | null;
          summary?: string | null;
          target_completion_date?: string | null;
          updated_at?: string;
        };
        Update: {
          authority_or_forum?: string | null;
          counterparty?: string | null;
          created_at?: string;
          id?: string;
          matter_id?: string;
          reference_number?: string | null;
          sub_category?: string | null;
          summary?: string | null;
          target_completion_date?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "matter_details_matter_id_fkey";
            columns: ["matter_id"];
            isOneToOne: true;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
      matters: {
        Row: {
          client_id: string;
          closed_on: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          matter_number: string;
          matter_type: Database["public"]["Enums"]["matter_type"];
          notes: string | null;
          opened_on: string;
          responsible_advocate: string | null;
          status: Database["public"]["Enums"]["matter_status"];
          title: string;
          updated_at: string;
        };
        Insert: {
          client_id: string;
          closed_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          matter_number?: string;
          matter_type: Database["public"]["Enums"]["matter_type"];
          notes?: string | null;
          opened_on?: string;
          responsible_advocate?: string | null;
          status?: Database["public"]["Enums"]["matter_status"];
          title: string;
          updated_at?: string;
        };
        Update: {
          client_id?: string;
          closed_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          matter_number?: string;
          matter_type?: Database["public"]["Enums"]["matter_type"];
          notes?: string | null;
          opened_on?: string;
          responsible_advocate?: string | null;
          status?: Database["public"]["Enums"]["matter_status"];
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "matters_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matters_responsible_advocate_fkey";
            columns: ["responsible_advocate"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      payment_allocations: {
        Row: {
          amount: number;
          charge_id: string;
          created_at: string;
          id: string;
          payment_id: string;
        };
        Insert: {
          amount: number;
          charge_id: string;
          created_at?: string;
          id?: string;
          payment_id: string;
        };
        Update: {
          amount?: number;
          charge_id?: string;
          created_at?: string;
          id?: string;
          payment_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payment_allocations_charge_id_fkey";
            columns: ["charge_id"];
            isOneToOne: false;
            referencedRelation: "charges";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payment_allocations_payment_id_fkey";
            columns: ["payment_id"];
            isOneToOne: false;
            referencedRelation: "payments";
            referencedColumns: ["id"];
          },
        ];
      };
      payments: {
        Row: {
          amount: number;
          client_id: string;
          created_at: string;
          evidence_mime: string | null;
          evidence_path: string | null;
          id: string;
          matter_id: string | null;
          method: string;
          notes: string | null;
          paid_on: string;
          receipt_number: string;
          recorded_by: string | null;
          reference: string | null;
          request_id: string | null;
          updated_at: string;
          verification_note: string | null;
          verification_status: Database["public"]["Enums"]["payment_verification_status"];
          verified_at: string | null;
          verified_by: string | null;
        };
        Insert: {
          amount: number;
          client_id: string;
          created_at?: string;
          evidence_mime?: string | null;
          evidence_path?: string | null;
          id?: string;
          matter_id: string | null;
          method: string;
          notes?: string | null;
          paid_on?: string;
          receipt_number?: string;
          recorded_by?: string | null;
          reference?: string | null;
          request_id?: string | null;
          updated_at?: string;
          verification_note?: string | null;
          verification_status?: Database["public"]["Enums"]["payment_verification_status"];
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Update: {
          amount?: number;
          client_id?: string;
          created_at?: string;
          evidence_mime?: string | null;
          evidence_path?: string | null;
          id?: string;
          matter_id?: string;
          method?: string;
          notes?: string | null;
          paid_on?: string;
          receipt_number?: string;
          recorded_by?: string | null;
          reference?: string | null;
          request_id?: string | null;
          updated_at?: string;
          verification_note?: string | null;
          verification_status?: Database["public"]["Enums"]["payment_verification_status"];
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "payments_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_matter_id_fkey";
            columns: ["matter_id"];
            isOneToOne: false;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          admin_mfa_recovery_pending: boolean;
          admin_mfa_verified_after: string;
          account_status: string;
          created_at: string;
          email: string;
          full_name: string;
          id: string;
          is_active: boolean;
          phone: string | null;
          title: string | null;
          updated_at: string;
        };
        Insert: {
          admin_mfa_recovery_pending?: boolean;
          admin_mfa_verified_after?: string;
          account_status?: string;
          created_at?: string;
          email: string;
          full_name?: string;
          id: string;
          is_active?: boolean;
          phone?: string | null;
          title?: string | null;
          updated_at?: string;
        };
        Update: {
          admin_mfa_recovery_pending?: boolean;
          admin_mfa_verified_after?: string;
          account_status?: string;
          created_at?: string;
          email?: string;
          full_name?: string;
          id?: string;
          is_active?: boolean;
          phone?: string | null;
          title?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      lawyer_applications: {
        Row: {
          applicant_id: string;
          application_statement: string;
          email: string;
          full_name: string;
          id: string;
          phone: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: string;
          submitted_at: string;
        };
        Insert: {
          applicant_id: string;
          application_statement: string;
          email: string;
          full_name: string;
          id?: string;
          phone?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          submitted_at?: string;
        };
        Update: {
          applicant_id?: string;
          application_statement?: string;
          email?: string;
          full_name?: string;
          id?: string;
          phone?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          submitted_at?: string;
        };
        Relationships: [];
      };
      auth_activity_logs: {
        Row: {
          actor_id: string | null;
          created_at: string;
          event_type: string;
          id: number;
          user_id: string;
        };
        Insert: {
          actor_id?: string | null;
          created_at?: string;
          event_type: string;
          id?: never;
          user_id: string;
        };
        Update: {
          actor_id?: string | null;
          created_at?: string;
          event_type?: string;
          id?: never;
          user_id?: string;
        };
        Relationships: [];
      };
      reminder_history: {
        Row: {
          action: string;
          created_at: string;
          id: string;
          note: string | null;
          performed_by: string | null;
          reminder_id: string;
        };
        Insert: {
          action: string;
          created_at?: string;
          id?: string;
          note?: string | null;
          performed_by?: string | null;
          reminder_id: string;
        };
        Update: {
          action?: string;
          created_at?: string;
          id?: string;
          note?: string | null;
          performed_by?: string | null;
          reminder_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reminder_history_reminder_id_fkey";
            columns: ["reminder_id"];
            isOneToOne: false;
            referencedRelation: "reminder_schedules";
            referencedColumns: ["id"];
          },
        ];
      };
      reminder_schedules: {
        Row: {
          assigned_to: string | null;
          client_id: string | null;
          created_at: string;
          created_by: string | null;
          details: string | null;
          due_at: string;
          id: string;
          matter_id: string | null;
          recurrence: string;
          reminder_sent_at: string | null;
          status: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          assigned_to?: string | null;
          client_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          details?: string | null;
          due_at: string;
          id?: string;
          matter_id?: string | null;
          recurrence?: string;
          reminder_sent_at?: string | null;
          status?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          assigned_to?: string | null;
          client_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          details?: string | null;
          due_at?: string;
          id?: string;
          matter_id?: string | null;
          recurrence?: string;
          reminder_sent_at?: string | null;
          status?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reminder_schedules_assigned_to_fkey";
            columns: ["assigned_to"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reminder_schedules_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reminder_schedules_matter_id_fkey";
            columns: ["matter_id"];
            isOneToOne: false;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
      user_roles: {
        Row: {
          created_at: string;
          id: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          role?: Database["public"]["Enums"]["app_role"];
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      charge_balances: {
        Row: {
          amount: number | null;
          amount_paid: number | null;
          balance: number | null;
          category: string | null;
          charge_date: string | null;
          client_id: string | null;
          court_attendance_id: string | null;
          court_filing_id: string | null;
          created_at: string | null;
          description: string | null;
          due_date: string | null;
          id: string | null;
          is_overdue: boolean | null;
          matter_id: string | null;
          notes: string | null;
          status: Database["public"]["Enums"]["charge_status"] | null;
          subtotal: number | null;
          vat_amount: number | null;
          vat_applicable: boolean | null;
          vat_rate: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "charges_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "charges_matter_id_fkey";
            columns: ["matter_id"];
            isOneToOne: false;
            referencedRelation: "matters";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Functions: {
      complete_reminder: {
        Args: { _note?: string | null; _reminder_id: string };
        Returns: string | null;
      };
      complete_admin_mfa_recovery: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      submit_lawyer_application: {
        Args: { _application_statement: string; _full_name: string; _phone?: string | null };
        Returns: string;
      };
      review_lawyer_application: {
        Args: { _application_id: string; _decision: string };
        Returns: Json;
      };
      record_auth_activity: {
        Args: { _event_type: string };
        Returns: undefined;
      };
      convert_consultation_to_matter: {
        Args: {
          _client_type?: string;
          _consultation_id: string;
          _details?: Json;
          _existing_client_id?: string | null;
          _matter_title: string;
          _responsible_advocate?: string | null;
        };
        Returns: {
          client_id: string;
          matter_id: string | null;
          matter_number: string;
        }[];
      };
      create_matter_with_details: {
        Args: {
          _client_id: string;
          _details?: Json;
          _matter_type: Database["public"]["Enums"]["matter_type"];
          _notes?: string | null;
          _responsible_advocate?: string | null;
          _status?: Database["public"]["Enums"]["matter_status"];
          _title: string;
        };
        Returns: Database["public"]["Tables"]["matters"]["Row"];
      };
      dashboard_stats: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"];
          _user_id: string;
        };
        Returns: boolean;
      };
      is_firm_member: {
        Args: { _user_id: string };
        Returns: boolean;
      };
      list_advocates: {
        Args: Record<PropertyKey, never>;
        Returns: {
          email: string;
          full_name: string;
          id: string;
          role: Database["public"]["Enums"]["app_role"];
          title: string | null;
        }[];
      };
      record_charge_payment: {
        Args: {
          _amount: number;
          _charge_id?: string | null;
          _client_id: string;
          _evidence_mime?: string | null;
          _evidence_path?: string | null;
          _matter_id?: string | null;
          _method: string;
          _notes?: string | null;
          _paid_on?: string;
          _reference?: string | null;
          _request_id?: string | null;
        };
        Returns: {
          allocated: number;
          payment_id: string;
          receipt_number: string;
          unallocated: number;
        }[];
      };
      set_user_role: {
        Args: {
          _new_role: Database["public"]["Enums"]["app_role"];
          _target_user_id: string;
        };
        Returns: undefined;
      };
      set_user_account_status: {
        Args: { _account_status: string; _target_user_id: string };
        Returns: undefined;
      };
      verify_payment: {
        Args: {
          _decision: Database["public"]["Enums"]["payment_verification_status"];
          _note?: string | null;
          _payment_id: string;
        };
        Returns: Database["public"]["Tables"]["payments"]["Row"];
      };
    };
    Enums: {
      app_role: "admin" | "advocate" | "staff" | "secretary";
      charge_status: "pending" | "partially_paid" | "paid" | "cancelled";
      consultation_status: "pending" | "confirmed" | "rescheduled" | "completed" | "cancelled";
      matter_status: "pending" | "in_progress" | "completed" | "cancelled";
      matter_type: "land" | "litigation" | "family" | "immigration" | "compliance" | "advisory";
      payment_verification_status: "pending" | "verified" | "rejected";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;
type DefaultSchema = DatabaseWithoutInternals["public"];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "advocate", "staff", "secretary"],
      charge_status: ["pending", "partially_paid", "paid", "cancelled"],
      consultation_status: ["pending", "confirmed", "rescheduled", "completed", "cancelled"],
      matter_status: ["pending", "in_progress", "completed", "cancelled"],
      matter_type: ["land", "litigation", "family", "immigration", "compliance", "advisory"],
      payment_verification_status: ["pending", "verified", "rejected"],
    },
  },
} as const;
