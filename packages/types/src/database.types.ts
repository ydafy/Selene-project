export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      addresses: {
        Row: {
          city: string;
          country: string;
          created_at: string;
          deleted_at: string | null;
          district: string | null;
          full_name: string;
          id: string;
          instructions: string | null;
          is_default: boolean;
          label: string;
          latitude: number | null;
          longitude: number | null;
          phone: string;
          state: string;
          street_line1: string;
          street_line2: string | null;
          street_number: string | null;
          user_id: string;
          zip_code: string;
        };
        ComputedFields: never;
        Insert: {
          city: string;
          country?: string;
          created_at?: string;
          deleted_at?: string | null;
          district?: string | null;
          full_name: string;
          id?: string;
          instructions?: string | null;
          is_default?: boolean;
          label: string;
          latitude?: number | null;
          longitude?: number | null;
          phone: string;
          state: string;
          street_line1: string;
          street_line2?: string | null;
          street_number?: string | null;
          user_id: string;
          zip_code: string;
        };
        Update: {
          city?: string;
          country?: string;
          created_at?: string;
          deleted_at?: string | null;
          district?: string | null;
          full_name?: string;
          id?: string;
          instructions?: string | null;
          is_default?: boolean;
          label?: string;
          latitude?: number | null;
          longitude?: number | null;
          phone?: string;
          state?: string;
          street_line1?: string;
          street_line2?: string | null;
          street_number?: string | null;
          user_id?: string;
          zip_code?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'addresses_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'addresses_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'addresses_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'addresses_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'addresses_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      admin_audit_logs: {
        Row: {
          action_type: string;
          admin_id: string;
          created_at: string;
          details: Json | null;
          id: string;
          target_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          action_type: string;
          admin_id: string;
          created_at?: string;
          details?: Json | null;
          id?: string;
          target_id?: string | null;
        };
        Update: {
          action_type?: string;
          admin_id?: string;
          created_at?: string;
          details?: Json | null;
          id?: string;
          target_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'admin_audit_logs_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'admin_audit_logs_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'admin_audit_logs_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'admin_audit_logs_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'admin_audit_logs_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      admin_user_notes: {
        Row: {
          admin_id: string;
          content: string;
          created_at: string;
          id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          admin_id: string;
          content: string;
          created_at?: string;
          id?: string;
          user_id: string;
        };
        Update: {
          admin_id?: string;
          content?: string;
          created_at?: string;
          id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'admin_user_notes_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'admin_user_notes_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'admin_user_notes_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'admin_user_notes_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'admin_user_notes_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'admin_user_notes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'admin_user_notes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'admin_user_notes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'admin_user_notes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'admin_user_notes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      blocked_users: {
        Row: {
          blocked_id: string;
          blocker_id: string;
          created_at: string;
          id: string;
        };
        ComputedFields: never;
        Insert: {
          blocked_id: string;
          blocker_id: string;
          created_at?: string;
          id?: string;
        };
        Update: {
          blocked_id?: string;
          blocker_id?: string;
          created_at?: string;
          id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'blocked_users_blocked_id_fkey';
            columns: ['blocked_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'blocked_users_blocked_id_fkey';
            columns: ['blocked_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'blocked_users_blocked_id_fkey';
            columns: ['blocked_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'blocked_users_blocked_id_fkey';
            columns: ['blocked_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'blocked_users_blocked_id_fkey';
            columns: ['blocked_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'blocked_users_blocker_id_fkey';
            columns: ['blocker_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'blocked_users_blocker_id_fkey';
            columns: ['blocker_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'blocked_users_blocker_id_fkey';
            columns: ['blocker_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'blocked_users_blocker_id_fkey';
            columns: ['blocker_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'blocked_users_blocker_id_fkey';
            columns: ['blocker_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      category_configurations: {
        Row: {
          category_name: string;
          filter_fields: NonNullable<Json>;
          sell_fields: NonNullable<Json>;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          category_name: string;
          filter_fields: NonNullable<Json>;
          sell_fields: NonNullable<Json>;
          updated_at?: string;
        };
        Update: {
          category_name?: string;
          filter_fields?: NonNullable<Json>;
          sell_fields?: NonNullable<Json>;
          updated_at?: string;
        };
        Relationships: [];
      };
      connect_payout_run_shipments: {
        Row: {
          created_at: string;
          id: string;
          net_payout_cents: number;
          run_id: string;
          shipment_id: string;
          status: string;
          transfer_started_at: string | null;
          transfer_token: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          net_payout_cents: number;
          run_id: string;
          shipment_id: string;
          status?: string;
          transfer_started_at?: string | null;
          transfer_token?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          net_payout_cents?: number;
          run_id?: string;
          shipment_id?: string;
          status?: string;
          transfer_started_at?: string | null;
          transfer_token?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'connect_payout_run_shipments_run_id_fkey';
            columns: ['run_id'];
            isOneToOne: false;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['payout_run_id'];
          },
          {
            foreignKeyName: 'connect_payout_run_shipments_run_id_fkey';
            columns: ['run_id'];
            isOneToOne: false;
            referencedRelation: 'connect_payout_runs';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'connect_payout_run_shipments_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'connect_payout_run_shipments_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'shipments';
            referencedColumns: ['id'];
          },
        ];
      };
      connect_payout_runs: {
        Row: {
          action_required_reason: string | null;
          actor_id: string;
          amount_cents: number;
          attempt_count: number;
          created_at: string;
          failed_at: string | null;
          failure_reason: string | null;
          id: string;
          idempotency_key: string;
          last_error: string | null;
          next_attempt_at: string | null;
          paid_at: string | null;
          payout_claim_expires_at: string | null;
          payout_claim_token: string | null;
          payout_create_attempted_at: string | null;
          release_stage: string | null;
          release_stage_version: number;
          retry_of_run_id: string | null;
          seller_id: string;
          status: string;
          stripe_payout_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          action_required_reason?: string | null;
          actor_id: string;
          amount_cents: number;
          attempt_count?: number;
          created_at?: string;
          failed_at?: string | null;
          failure_reason?: string | null;
          id?: string;
          idempotency_key: string;
          last_error?: string | null;
          next_attempt_at?: string | null;
          paid_at?: string | null;
          payout_claim_expires_at?: string | null;
          payout_claim_token?: string | null;
          payout_create_attempted_at?: string | null;
          release_stage?: string | null;
          release_stage_version?: number;
          retry_of_run_id?: string | null;
          seller_id: string;
          status?: string;
          stripe_payout_id?: string | null;
          updated_at?: string;
        };
        Update: {
          action_required_reason?: string | null;
          actor_id?: string;
          amount_cents?: number;
          attempt_count?: number;
          created_at?: string;
          failed_at?: string | null;
          failure_reason?: string | null;
          id?: string;
          idempotency_key?: string;
          last_error?: string | null;
          next_attempt_at?: string | null;
          paid_at?: string | null;
          payout_claim_expires_at?: string | null;
          payout_claim_token?: string | null;
          payout_create_attempted_at?: string | null;
          release_stage?: string | null;
          release_stage_version?: number;
          retry_of_run_id?: string | null;
          seller_id?: string;
          status?: string;
          stripe_payout_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'connect_payout_runs_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_retry_of_run_id_fkey';
            columns: ['retry_of_run_id'];
            isOneToOne: false;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['payout_run_id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_retry_of_run_id_fkey';
            columns: ['retry_of_run_id'];
            isOneToOne: false;
            referencedRelation: 'connect_payout_runs';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      disputes: {
        Row: {
          admin_notes: string | null;
          buyer_evidence: Json | null;
          buyer_id: string;
          created_at: string | null;
          description: string;
          id: string;
          locked_at: string | null;
          locked_by: string | null;
          order_id: string;
          reason: Database['public']['Enums']['dispute_reason'];
          resolution_type: string | null;
          resolved_by: string | null;
          return_delivered_at: string | null;
          return_label_url: string | null;
          return_last_tracked_at: string | null;
          return_payout_id: string | null;
          return_payout_status: string | null;
          return_tracking_number: string | null;
          seller_evidence: Json | null;
          seller_id: string;
          shipment_id: string | null;
          status: Database['public']['Enums']['dispute_status'];
          updated_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          admin_notes?: string | null;
          buyer_evidence?: Json | null;
          buyer_id: string;
          created_at?: string | null;
          description: string;
          id?: string;
          locked_at?: string | null;
          locked_by?: string | null;
          order_id: string;
          reason: Database['public']['Enums']['dispute_reason'];
          resolution_type?: string | null;
          resolved_by?: string | null;
          return_delivered_at?: string | null;
          return_label_url?: string | null;
          return_last_tracked_at?: string | null;
          return_payout_id?: string | null;
          return_payout_status?: string | null;
          return_tracking_number?: string | null;
          seller_evidence?: Json | null;
          seller_id: string;
          shipment_id?: string | null;
          status?: Database['public']['Enums']['dispute_status'];
          updated_at?: string | null;
        };
        Update: {
          admin_notes?: string | null;
          buyer_evidence?: Json | null;
          buyer_id?: string;
          created_at?: string | null;
          description?: string;
          id?: string;
          locked_at?: string | null;
          locked_by?: string | null;
          order_id?: string;
          reason?: Database['public']['Enums']['dispute_reason'];
          resolution_type?: string | null;
          resolved_by?: string | null;
          return_delivered_at?: string | null;
          return_label_url?: string | null;
          return_last_tracked_at?: string | null;
          return_payout_id?: string | null;
          return_payout_status?: string | null;
          return_tracking_number?: string | null;
          seller_evidence?: Json | null;
          seller_id?: string;
          shipment_id?: string | null;
          status?: Database['public']['Enums']['dispute_status'];
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'disputes_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'disputes_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'disputes_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'disputes_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'disputes_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['order_id'];
          },
          {
            foreignKeyName: 'disputes_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'disputes_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'disputes_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'disputes_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'disputes_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'disputes_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: true;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'disputes_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: true;
            referencedRelation: 'shipments';
            referencedColumns: ['id'];
          },
        ];
      };
      favorites: {
        Row: {
          created_at: string;
          id: string;
          product_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          product_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          product_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'favorites_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'admin_product_queue_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'favorites_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'favorites_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products_public';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'favorites_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'favorites_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'favorites_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'favorites_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'favorites_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      mexico_zips: {
        Row: {
          city: string | null;
          district: string | null;
          id: number;
          state_code: string | null;
          state_name: string | null;
          zip_code: string | null;
        };
        ComputedFields: never;
        Insert: {
          city?: string | null;
          district?: string | null;
          id?: number;
          state_code?: string | null;
          state_name?: string | null;
          zip_code?: string | null;
        };
        Update: {
          city?: string | null;
          district?: string | null;
          id?: number;
          state_code?: string | null;
          state_name?: string | null;
          zip_code?: string | null;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          action_path: string | null;
          created_at: string;
          deleted_at: string | null;
          event_kind:
            Database['public']['Enums']['notification_event_kind'] | null;
          event_payload: NonNullable<Json>;
          id: string;
          message: string | null;
          read: boolean;
          source_event_key: string | null;
          title: string | null;
          type: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          action_path?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          event_kind?:
            Database['public']['Enums']['notification_event_kind'] | null;
          event_payload?: NonNullable<Json>;
          id?: string;
          message?: string | null;
          read?: boolean;
          source_event_key?: string | null;
          title?: string | null;
          type: string;
          user_id: string;
        };
        Update: {
          action_path?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          event_kind?:
            Database['public']['Enums']['notification_event_kind'] | null;
          event_payload?: NonNullable<Json>;
          id?: string;
          message?: string | null;
          read?: boolean;
          source_event_key?: string | null;
          title?: string | null;
          type?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notifications_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'notifications_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'notifications_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'notifications_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'notifications_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      order_items: {
        Row: {
          commission_amount_cents: number;
          created_at: string;
          id: string;
          net_payout_cents: number;
          order_id: string;
          price_at_purchase_cents: number;
          product_id: string;
          seller_id: string;
          shipment_id: string;
          shipping_amount_cents: number;
          shipping_payer: string;
        };
        ComputedFields: never;
        Insert: {
          commission_amount_cents?: number;
          created_at?: string;
          id?: string;
          net_payout_cents?: number;
          order_id: string;
          price_at_purchase_cents: number;
          product_id: string;
          seller_id: string;
          shipment_id: string;
          shipping_amount_cents?: number;
          shipping_payer?: string;
        };
        Update: {
          commission_amount_cents?: number;
          created_at?: string;
          id?: string;
          net_payout_cents?: number;
          order_id?: string;
          price_at_purchase_cents?: number;
          product_id?: string;
          seller_id?: string;
          shipment_id?: string;
          shipping_amount_cents?: number;
          shipping_payer?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'order_items_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['order_id'];
          },
          {
            foreignKeyName: 'order_items_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'admin_product_queue_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products_public';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'order_items_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'order_items_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'order_items_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'shipments';
            referencedColumns: ['id'];
          },
        ];
      };
      orders: {
        Row: {
          actual_stripe_fee_cents: number | null;
          buyer_id: string;
          cancellation_loss_cents: number | null;
          compensation_attempt_count: number;
          compensation_last_error: string | null;
          compensation_lease_expires_at: string | null;
          compensation_state: string | null;
          completed_at: string | null;
          created_at: string;
          currency: string;
          delivered_at: string | null;
          evidence_purged_at: string | null;
          id: string;
          next_compensation_retry_at: string | null;
          payment_processing: boolean;
          payment_processing_reason: string | null;
          service_fee_amount_cents: number;
          shipping_address: NonNullable<Json>;
          status: Database['public']['Enums']['order_status'];
          stripe_charge_id: string | null;
          stripe_fee_reconciled_at: string | null;
          stripe_payment_intent_id: string | null;
          stripe_refund_id: string | null;
          stripe_transfer_group: string | null;
          total_amount_cents: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          actual_stripe_fee_cents?: number | null;
          buyer_id: string;
          cancellation_loss_cents?: number | null;
          compensation_attempt_count?: number;
          compensation_last_error?: string | null;
          compensation_lease_expires_at?: string | null;
          compensation_state?: string | null;
          completed_at?: string | null;
          created_at?: string;
          currency?: string;
          delivered_at?: string | null;
          evidence_purged_at?: string | null;
          id?: string;
          next_compensation_retry_at?: string | null;
          payment_processing?: boolean;
          payment_processing_reason?: string | null;
          service_fee_amount_cents?: number;
          shipping_address: NonNullable<Json>;
          status?: Database['public']['Enums']['order_status'];
          stripe_charge_id?: string | null;
          stripe_fee_reconciled_at?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_refund_id?: string | null;
          stripe_transfer_group?: string | null;
          total_amount_cents: number;
          updated_at?: string;
        };
        Update: {
          actual_stripe_fee_cents?: number | null;
          buyer_id?: string;
          cancellation_loss_cents?: number | null;
          compensation_attempt_count?: number;
          compensation_last_error?: string | null;
          compensation_lease_expires_at?: string | null;
          compensation_state?: string | null;
          completed_at?: string | null;
          created_at?: string;
          currency?: string;
          delivered_at?: string | null;
          evidence_purged_at?: string | null;
          id?: string;
          next_compensation_retry_at?: string | null;
          payment_processing?: boolean;
          payment_processing_reason?: string | null;
          service_fee_amount_cents?: number;
          shipping_address?: NonNullable<Json>;
          status?: Database['public']['Enums']['order_status'];
          stripe_charge_id?: string | null;
          stripe_fee_reconciled_at?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_refund_id?: string | null;
          stripe_transfer_group?: string | null;
          total_amount_cents?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'orders_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'orders_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'orders_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      product_verification_evidence: {
        Row: {
          created_at: string;
          id: string;
          kind: Database['public']['Enums']['verification_evidence_kind'];
          storage_path: string;
          verification_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          kind: Database['public']['Enums']['verification_evidence_kind'];
          storage_path: string;
          verification_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: Database['public']['Enums']['verification_evidence_kind'];
          storage_path?: string;
          verification_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'product_verification_evidence_verification_id_fkey';
            columns: ['verification_id'];
            isOneToOne: false;
            referencedRelation: 'admin_product_queue_view';
            referencedColumns: ['verification_id'];
          },
          {
            foreignKeyName: 'product_verification_evidence_verification_id_fkey';
            columns: ['verification_id'];
            isOneToOne: false;
            referencedRelation: 'product_verifications';
            referencedColumns: ['id'];
          },
        ];
      };
      product_verifications: {
        Row: {
          benchmark_score: number | null;
          decided_at: string | null;
          decided_by: string | null;
          decision:
            Database['public']['Enums']['product_verification_decision'] | null;
          id: string;
          locked_at: string | null;
          locked_by: string | null;
          private_note_id: string | null;
          product_id: string;
          public_note: string | null;
          submitted_at: string;
          submitted_by: string;
        };
        ComputedFields: never;
        Insert: {
          benchmark_score?: number | null;
          decided_at?: string | null;
          decided_by?: string | null;
          decision?:
            Database['public']['Enums']['product_verification_decision'] | null;
          id?: string;
          locked_at?: string | null;
          locked_by?: string | null;
          private_note_id?: string | null;
          product_id: string;
          public_note?: string | null;
          submitted_at?: string;
          submitted_by: string;
        };
        Update: {
          benchmark_score?: number | null;
          decided_at?: string | null;
          decided_by?: string | null;
          decision?:
            Database['public']['Enums']['product_verification_decision'] | null;
          id?: string;
          locked_at?: string | null;
          locked_by?: string | null;
          private_note_id?: string | null;
          product_id?: string;
          public_note?: string | null;
          submitted_at?: string;
          submitted_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'product_verifications_decided_by_fkey';
            columns: ['decided_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'product_verifications_decided_by_fkey';
            columns: ['decided_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'product_verifications_decided_by_fkey';
            columns: ['decided_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_decided_by_fkey';
            columns: ['decided_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_decided_by_fkey';
            columns: ['decided_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'product_verifications_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'product_verifications_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_private_note_id_fkey';
            columns: ['private_note_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_notes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'admin_product_queue_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products_public';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_submitted_by_fkey';
            columns: ['submitted_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'product_verifications_submitted_by_fkey';
            columns: ['submitted_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'product_verifications_submitted_by_fkey';
            columns: ['submitted_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_submitted_by_fkey';
            columns: ['submitted_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_submitted_by_fkey';
            columns: ['submitted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      products: {
        Row: {
          aspect_ratio: number;
          category: string;
          condition: string;
          created_at: string;
          deleted_at: string | null;
          description: string;
          fts: unknown;
          id: string;
          images: string[];
          name: string;
          origin_zip: string | null;
          package_preset: string | null;
          price_cents: number;
          publication_commission_rate: number;
          publication_insurance_rate: number;
          publication_shipping_reserve_cents: number;
          reserved_at: string | null;
          seller_id: string;
          shipping_cost_cents: number;
          shipping_payer: string;
          specifications: NonNullable<Json>;
          status: Database['public']['Enums']['product_status'];
          status_before_account_hold:
            Database['public']['Enums']['product_status'] | null;
          updated_at: string;
          usage: string;
          views: number;
        };
        ComputedFields: never;
        Insert: {
          aspect_ratio?: number;
          category: string;
          condition: string;
          created_at?: string;
          deleted_at?: string | null;
          description: string;
          fts?: unknown;
          id?: string;
          images?: string[];
          name: string;
          origin_zip?: string | null;
          package_preset?: string | null;
          price_cents: number;
          publication_commission_rate: number;
          publication_insurance_rate: number;
          publication_shipping_reserve_cents: number;
          reserved_at?: string | null;
          seller_id: string;
          shipping_cost_cents?: number;
          shipping_payer?: string;
          specifications?: NonNullable<Json>;
          status?: Database['public']['Enums']['product_status'];
          status_before_account_hold?:
            Database['public']['Enums']['product_status'] | null;
          updated_at?: string;
          usage: string;
          views?: number;
        };
        Update: {
          aspect_ratio?: number;
          category?: string;
          condition?: string;
          created_at?: string;
          deleted_at?: string | null;
          description?: string;
          fts?: unknown;
          id?: string;
          images?: string[];
          name?: string;
          origin_zip?: string | null;
          package_preset?: string | null;
          price_cents?: number;
          publication_commission_rate?: number;
          publication_insurance_rate?: number;
          publication_shipping_reserve_cents?: number;
          reserved_at?: string | null;
          seller_id?: string;
          shipping_cost_cents?: number;
          shipping_payer?: string;
          specifications?: NonNullable<Json>;
          status?: Database['public']['Enums']['product_status'];
          status_before_account_hold?:
            Database['public']['Enums']['product_status'] | null;
          updated_at?: string;
          usage?: string;
          views?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'products_category_fkey';
            columns: ['category'];
            isOneToOne: false;
            referencedRelation: 'category_configurations';
            referencedColumns: ['category_name'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          average_rating: number;
          created_at: string;
          deleted_at: string | null;
          id: string;
          is_verified_seller: boolean;
          total_reviews: number;
          total_sales: number;
          updated_at: string;
          username: string | null;
        };
        ComputedFields: never;
        Insert: {
          avatar_url?: string | null;
          average_rating?: number;
          created_at?: string;
          deleted_at?: string | null;
          id: string;
          is_verified_seller?: boolean;
          total_reviews?: number;
          total_sales?: number;
          updated_at?: string;
          username?: string | null;
        };
        Update: {
          avatar_url?: string | null;
          average_rating?: number;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          is_verified_seller?: boolean;
          total_reviews?: number;
          total_sales?: number;
          updated_at?: string;
          username?: string | null;
        };
        Relationships: [];
      };
      profiles_private: {
        Row: {
          email: string | null;
          id: string;
          last_sign_in_at: string | null;
          phone_number: string | null;
          role: Database['public']['Enums']['user_role'];
          status: Database['public']['Enums']['account_status'];
          status_reason: string | null;
          status_updated_at: string | null;
          status_updated_by: string | null;
          stripe_account_id: string | null;
          stripe_customer_id: string | null;
          stripe_onboarding_refreshed_at: string | null;
          stripe_onboarding_status: Database['public']['Enums']['stripe_onboarding_status'];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          email?: string | null;
          id: string;
          last_sign_in_at?: string | null;
          phone_number?: string | null;
          role?: Database['public']['Enums']['user_role'];
          status?: Database['public']['Enums']['account_status'];
          status_reason?: string | null;
          status_updated_at?: string | null;
          status_updated_by?: string | null;
          stripe_account_id?: string | null;
          stripe_customer_id?: string | null;
          stripe_onboarding_refreshed_at?: string | null;
          stripe_onboarding_status?: Database['public']['Enums']['stripe_onboarding_status'];
          updated_at?: string;
        };
        Update: {
          email?: string | null;
          id?: string;
          last_sign_in_at?: string | null;
          phone_number?: string | null;
          role?: Database['public']['Enums']['user_role'];
          status?: Database['public']['Enums']['account_status'];
          status_reason?: string | null;
          status_updated_at?: string | null;
          status_updated_by?: string | null;
          stripe_account_id?: string | null;
          stripe_customer_id?: string | null;
          stripe_onboarding_refreshed_at?: string | null;
          stripe_onboarding_status?: Database['public']['Enums']['stripe_onboarding_status'];
          updated_at?: string;
        };
        Relationships: [];
      };
      push_deliveries: {
        Row: {
          attempts: number;
          channel: string;
          claim_token: string | null;
          claimed_at: string | null;
          created_at: string;
          expo_ticket_id: string | null;
          id: string;
          last_error: string | null;
          next_attempt_at: string;
          notification_id: string;
          push_token_id: string;
          receipt_checked_at: string | null;
          receipt_error: string | null;
          receipt_status: string | null;
          sent_at: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          channel: string;
          claim_token?: string | null;
          claimed_at?: string | null;
          created_at?: string;
          expo_ticket_id?: string | null;
          id?: string;
          last_error?: string | null;
          next_attempt_at?: string;
          notification_id: string;
          push_token_id: string;
          receipt_checked_at?: string | null;
          receipt_error?: string | null;
          receipt_status?: string | null;
          sent_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          attempts?: number;
          channel?: string;
          claim_token?: string | null;
          claimed_at?: string | null;
          created_at?: string;
          expo_ticket_id?: string | null;
          id?: string;
          last_error?: string | null;
          next_attempt_at?: string;
          notification_id?: string;
          push_token_id?: string;
          receipt_checked_at?: string | null;
          receipt_error?: string | null;
          receipt_status?: string | null;
          sent_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'push_deliveries_notification_id_fkey';
            columns: ['notification_id'];
            isOneToOne: false;
            referencedRelation: 'notifications';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'push_deliveries_push_token_id_fkey';
            columns: ['push_token_id'];
            isOneToOne: false;
            referencedRelation: 'push_tokens';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'push_deliveries_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'push_deliveries_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'push_deliveries_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'push_deliveries_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'push_deliveries_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      push_event_policy: {
        Row: {
          channel: string;
          event_kind: Database['public']['Enums']['notification_event_kind'];
          recipient_role: string;
        };
        ComputedFields: never;
        Insert: {
          channel: string;
          event_kind: Database['public']['Enums']['notification_event_kind'];
          recipient_role: string;
        };
        Update: {
          channel?: string;
          event_kind?: Database['public']['Enums']['notification_event_kind'];
          recipient_role?: string;
        };
        Relationships: [];
      };
      push_tokens: {
        Row: {
          created_at: string;
          disabled_at: string | null;
          disabled_reason: string | null;
          id: string;
          locale: string;
          platform: string;
          token: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          disabled_at?: string | null;
          disabled_reason?: string | null;
          id?: string;
          locale?: string;
          platform: string;
          token: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          disabled_at?: string | null;
          disabled_reason?: string | null;
          id?: string;
          locale?: string;
          platform?: string;
          token?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'push_tokens_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'push_tokens_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'push_tokens_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'push_tokens_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'push_tokens_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      refunds: {
        Row: {
          amount_cents: number;
          cancellation_operation_id: string | null;
          created_at: string;
          dispute_id: string | null;
          failure_reason: string | null;
          id: string;
          purpose: Database['public']['Enums']['refund_purpose'];
          recorded_seq: number;
          shipment_id: string | null;
          status: Database['public']['Enums']['refund_status'];
          status_updated_at: string;
          stripe_payment_intent_id: string;
          stripe_refund_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          cancellation_operation_id?: string | null;
          created_at?: string;
          dispute_id?: string | null;
          failure_reason?: string | null;
          id?: string;
          purpose: Database['public']['Enums']['refund_purpose'];
          recorded_seq?: never;
          shipment_id?: string | null;
          status: Database['public']['Enums']['refund_status'];
          status_updated_at: string;
          stripe_payment_intent_id: string;
          stripe_refund_id: string;
        };
        Update: {
          amount_cents?: number;
          cancellation_operation_id?: string | null;
          created_at?: string;
          dispute_id?: string | null;
          failure_reason?: string | null;
          id?: string;
          purpose?: Database['public']['Enums']['refund_purpose'];
          recorded_seq?: never;
          shipment_id?: string | null;
          status?: Database['public']['Enums']['refund_status'];
          status_updated_at?: string;
          stripe_payment_intent_id?: string;
          stripe_refund_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'refunds_cancellation_operation_id_fkey';
            columns: ['cancellation_operation_id'];
            isOneToOne: false;
            referencedRelation: 'shipment_cancellation_operations';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'refunds_dispute_id_fkey';
            columns: ['dispute_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['dispute_id'];
          },
          {
            foreignKeyName: 'refunds_dispute_id_fkey';
            columns: ['dispute_id'];
            isOneToOne: false;
            referencedRelation: 'disputes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'refunds_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'refunds_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'shipments';
            referencedColumns: ['id'];
          },
        ];
      };
      reports: {
        Row: {
          created_at: string;
          details: string | null;
          id: string;
          outcome: Database['public']['Enums']['report_outcome'] | null;
          reason: Database['public']['Enums']['report_reason'];
          reporter_id: string;
          resolution_note: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          status: Database['public']['Enums']['report_status'];
          target_product_id: string | null;
          target_user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          details?: string | null;
          id?: string;
          outcome?: Database['public']['Enums']['report_outcome'] | null;
          reason: Database['public']['Enums']['report_reason'];
          reporter_id: string;
          resolution_note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: Database['public']['Enums']['report_status'];
          target_product_id?: string | null;
          target_user_id?: string | null;
        };
        Update: {
          created_at?: string;
          details?: string | null;
          id?: string;
          outcome?: Database['public']['Enums']['report_outcome'] | null;
          reason?: Database['public']['Enums']['report_reason'];
          reporter_id?: string;
          resolution_note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: Database['public']['Enums']['report_status'];
          target_product_id?: string | null;
          target_user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'reports_reporter_id_fkey';
            columns: ['reporter_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'reports_reporter_id_fkey';
            columns: ['reporter_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'reports_reporter_id_fkey';
            columns: ['reporter_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_reporter_id_fkey';
            columns: ['reporter_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_reporter_id_fkey';
            columns: ['reporter_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'reports_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'reports_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_target_product_id_fkey';
            columns: ['target_product_id'];
            isOneToOne: false;
            referencedRelation: 'admin_product_queue_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_target_product_id_fkey';
            columns: ['target_product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_target_product_id_fkey';
            columns: ['target_product_id'];
            isOneToOne: false;
            referencedRelation: 'products_public';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_target_user_id_fkey';
            columns: ['target_user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'reports_target_user_id_fkey';
            columns: ['target_user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'reports_target_user_id_fkey';
            columns: ['target_user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_target_user_id_fkey';
            columns: ['target_user_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reports_target_user_id_fkey';
            columns: ['target_user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      reviews: {
        Row: {
          comment: string | null;
          created_at: string;
          id: string;
          order_id: string | null;
          product_id: string | null;
          rating: number;
          reviewer_id: string;
          seller_id: string;
          shipment_id: string;
        };
        ComputedFields: never;
        Insert: {
          comment?: string | null;
          created_at?: string;
          id?: string;
          order_id?: string | null;
          product_id?: string | null;
          rating: number;
          reviewer_id: string;
          seller_id: string;
          shipment_id: string;
        };
        Update: {
          comment?: string | null;
          created_at?: string;
          id?: string;
          order_id?: string | null;
          product_id?: string | null;
          rating?: number;
          reviewer_id?: string;
          seller_id?: string;
          shipment_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'reviews_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['order_id'];
          },
          {
            foreignKeyName: 'reviews_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reviews_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'admin_product_queue_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reviews_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reviews_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products_public';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reviews_reviewer_id_fkey';
            columns: ['reviewer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'reviews_reviewer_id_fkey';
            columns: ['reviewer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'reviews_reviewer_id_fkey';
            columns: ['reviewer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reviews_reviewer_id_fkey';
            columns: ['reviewer_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reviews_reviewer_id_fkey';
            columns: ['reviewer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reviews_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'reviews_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'reviews_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reviews_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reviews_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reviews_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'reviews_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'shipments';
            referencedColumns: ['id'];
          },
        ];
      };
      shipment_cancellation_operations: {
        Row: {
          actor_id: string | null;
          cancellation_loss_cents: number | null;
          carrier_balance_returned: boolean | null;
          carrier_balance_returned_at: string | null;
          carrier_cancellation_outcome: string | null;
          carrier_cancellation_recorded_at: string | null;
          claim_expires_at: string;
          claim_token: string;
          created_at: string;
          external_started_at: string | null;
          label_cost_loss_cents: number | null;
          late_carrier_activity_acknowledged_at: string | null;
          late_carrier_activity_acknowledged_by: string | null;
          late_carrier_activity_acknowledged_note: string | null;
          late_carrier_activity_at: string | null;
          late_carrier_activity_event_type:
            Database['public']['Enums']['shipment_tracking_event_type'] | null;
          operation_key: string | null;
          order_id: string;
          reason: string;
          recovery_escalated_at: string | null;
          recovery_escalation_reason: string | null;
          refund_failure_reason: string | null;
          refund_id: string | null;
          refund_request: Json | null;
          refund_resolution_reference: string | null;
          refund_resolved_at: string | null;
          refund_resolved_by: string | null;
          refund_status: string | null;
          refund_status_updated_at: string | null;
          review_reason: string | null;
          review_required_at: string | null;
          review_resolution: string | null;
          review_resolution_note: string | null;
          review_resolved_at: string | null;
          review_resolved_by: string | null;
          shipment_id: string;
          source: string;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          cancellation_loss_cents?: number | null;
          carrier_balance_returned?: boolean | null;
          carrier_balance_returned_at?: string | null;
          carrier_cancellation_outcome?: string | null;
          carrier_cancellation_recorded_at?: string | null;
          claim_expires_at: string;
          claim_token: string;
          created_at?: string;
          external_started_at?: string | null;
          label_cost_loss_cents?: number | null;
          late_carrier_activity_acknowledged_at?: string | null;
          late_carrier_activity_acknowledged_by?: string | null;
          late_carrier_activity_acknowledged_note?: string | null;
          late_carrier_activity_at?: string | null;
          late_carrier_activity_event_type?:
            Database['public']['Enums']['shipment_tracking_event_type'] | null;
          operation_key?: never;
          order_id: string;
          reason: string;
          recovery_escalated_at?: string | null;
          recovery_escalation_reason?: string | null;
          refund_failure_reason?: string | null;
          refund_id?: string | null;
          refund_request?: Json | null;
          refund_resolution_reference?: string | null;
          refund_resolved_at?: string | null;
          refund_resolved_by?: string | null;
          refund_status?: string | null;
          refund_status_updated_at?: string | null;
          review_reason?: string | null;
          review_required_at?: string | null;
          review_resolution?: string | null;
          review_resolution_note?: string | null;
          review_resolved_at?: string | null;
          review_resolved_by?: string | null;
          shipment_id: string;
          source: string;
        };
        Update: {
          actor_id?: string | null;
          cancellation_loss_cents?: number | null;
          carrier_balance_returned?: boolean | null;
          carrier_balance_returned_at?: string | null;
          carrier_cancellation_outcome?: string | null;
          carrier_cancellation_recorded_at?: string | null;
          claim_expires_at?: string;
          claim_token?: string;
          created_at?: string;
          external_started_at?: string | null;
          label_cost_loss_cents?: number | null;
          late_carrier_activity_acknowledged_at?: string | null;
          late_carrier_activity_acknowledged_by?: string | null;
          late_carrier_activity_acknowledged_note?: string | null;
          late_carrier_activity_at?: string | null;
          late_carrier_activity_event_type?:
            Database['public']['Enums']['shipment_tracking_event_type'] | null;
          operation_key?: never;
          order_id?: string;
          reason?: string;
          recovery_escalated_at?: string | null;
          recovery_escalation_reason?: string | null;
          refund_failure_reason?: string | null;
          refund_id?: string | null;
          refund_request?: Json | null;
          refund_resolution_reference?: string | null;
          refund_resolved_at?: string | null;
          refund_resolved_by?: string | null;
          refund_status?: string | null;
          refund_status_updated_at?: string | null;
          review_reason?: string | null;
          review_required_at?: string | null;
          review_resolution?: string | null;
          review_resolution_note?: string | null;
          review_resolved_at?: string | null;
          review_resolved_by?: string | null;
          shipment_id?: string;
          source?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shipment_cancellation_operations_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['order_id'];
          },
          {
            foreignKeyName: 'shipment_cancellation_operations_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_cancellation_operations_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: true;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'shipment_cancellation_operations_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: true;
            referencedRelation: 'shipments';
            referencedColumns: ['id'];
          },
        ];
      };
      shipment_cancellation_reviews: {
        Row: {
          id: string;
          reason: string;
          required_at: string;
          resolution: string | null;
          resolution_note: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          shipment_id: string;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          reason: string;
          required_at?: string;
          resolution?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          shipment_id: string;
        };
        Update: {
          id?: string;
          reason?: string;
          required_at?: string;
          resolution?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          shipment_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shipment_cancellation_reviews_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'shipment_cancellation_reviews_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'shipment_cancellation_reviews_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_cancellation_reviews_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_cancellation_reviews_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_cancellation_reviews_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'shipment_cancellation_operations';
            referencedColumns: ['shipment_id'];
          },
        ];
      };
      shipment_carrier_cancellations: {
        Row: {
          balance_returned: boolean | null;
          balance_returned_at: string | null;
          outcome: string;
          recorded_at: string;
          shipment_id: string;
        };
        ComputedFields: never;
        Insert: {
          balance_returned?: boolean | null;
          balance_returned_at?: string | null;
          outcome: string;
          recorded_at?: string;
          shipment_id: string;
        };
        Update: {
          balance_returned?: boolean | null;
          balance_returned_at?: string | null;
          outcome?: string;
          recorded_at?: string;
          shipment_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shipment_carrier_cancellations_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: true;
            referencedRelation: 'shipment_cancellation_operations';
            referencedColumns: ['shipment_id'];
          },
        ];
      };
      shipment_completion_events: {
        Row: {
          actor_id: string | null;
          completed_at: string;
          created_at: string;
          id: string;
          idempotency_key: string;
          is_connect: boolean;
          order_id: string;
          shipment_id: string;
          source: string;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          completed_at?: string;
          created_at?: string;
          id?: string;
          idempotency_key: string;
          is_connect: boolean;
          order_id: string;
          shipment_id: string;
          source: string;
        };
        Update: {
          actor_id?: string | null;
          completed_at?: string;
          created_at?: string;
          id?: string;
          idempotency_key?: string;
          is_connect?: boolean;
          order_id?: string;
          shipment_id?: string;
          source?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shipment_completion_events_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'shipment_completion_events_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'shipment_completion_events_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_completion_events_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_completion_events_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_completion_events_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['order_id'];
          },
          {
            foreignKeyName: 'shipment_completion_events_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_completion_events_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: true;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'shipment_completion_events_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: true;
            referencedRelation: 'shipments';
            referencedColumns: ['id'];
          },
        ];
      };
      shipment_label_events: {
        Row: {
          actor_id: string | null;
          created_at: string;
          event_type: string;
          id: string;
          metadata: NonNullable<Json>;
          shipment_id: string;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          created_at?: string;
          event_type: string;
          id?: string;
          metadata?: NonNullable<Json>;
          shipment_id: string;
        };
        Update: {
          actor_id?: string | null;
          created_at?: string;
          event_type?: string;
          id?: string;
          metadata?: NonNullable<Json>;
          shipment_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shipment_label_events_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'shipment_label_events_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'shipments';
            referencedColumns: ['id'];
          },
        ];
      };
      shipment_late_carrier_activities: {
        Row: {
          acknowledged_at: string | null;
          acknowledged_by: string | null;
          acknowledged_note: string | null;
          event_type: Database['public']['Enums']['shipment_tracking_event_type'];
          first_activity_at: string;
          shipment_id: string;
        };
        ComputedFields: never;
        Insert: {
          acknowledged_at?: string | null;
          acknowledged_by?: string | null;
          acknowledged_note?: string | null;
          event_type: Database['public']['Enums']['shipment_tracking_event_type'];
          first_activity_at: string;
          shipment_id: string;
        };
        Update: {
          acknowledged_at?: string | null;
          acknowledged_by?: string | null;
          acknowledged_note?: string | null;
          event_type?: Database['public']['Enums']['shipment_tracking_event_type'];
          first_activity_at?: string;
          shipment_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shipment_late_carrier_activities_acknowledged_by_fkey';
            columns: ['acknowledged_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'shipment_late_carrier_activities_acknowledged_by_fkey';
            columns: ['acknowledged_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'shipment_late_carrier_activities_acknowledged_by_fkey';
            columns: ['acknowledged_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_late_carrier_activities_acknowledged_by_fkey';
            columns: ['acknowledged_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_late_carrier_activities_acknowledged_by_fkey';
            columns: ['acknowledged_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_late_carrier_activities_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: true;
            referencedRelation: 'shipment_cancellation_operations';
            referencedColumns: ['shipment_id'];
          },
        ];
      };
      shipment_payout_hold_notes: {
        Row: {
          admin_id: string;
          created_at: string;
          id: string;
          note: string;
          shipment_id: string;
        };
        ComputedFields: never;
        Insert: {
          admin_id: string;
          created_at?: string;
          id?: string;
          note: string;
          shipment_id: string;
        };
        Update: {
          admin_id?: string;
          created_at?: string;
          id?: string;
          note?: string;
          shipment_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shipment_payout_hold_notes_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'shipments';
            referencedColumns: ['id'];
          },
        ];
      };
      shipment_refund_escalations: {
        Row: {
          escalated_at: string;
          reason: string;
          shipment_id: string;
        };
        ComputedFields: never;
        Insert: {
          escalated_at?: string;
          reason: string;
          shipment_id: string;
        };
        Update: {
          escalated_at?: string;
          reason?: string;
          shipment_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shipment_refund_escalations_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: true;
            referencedRelation: 'shipment_cancellation_operations';
            referencedColumns: ['shipment_id'];
          },
        ];
      };
      shipment_refund_resolutions: {
        Row: {
          reference: string;
          refund_id: string | null;
          resolved_at: string;
          resolved_by: string;
          shipment_id: string;
        };
        ComputedFields: never;
        Insert: {
          reference: string;
          refund_id?: string | null;
          resolved_at?: string;
          resolved_by: string;
          shipment_id: string;
        };
        Update: {
          reference?: string;
          refund_id?: string | null;
          resolved_at?: string;
          resolved_by?: string;
          shipment_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shipment_refund_resolutions_refund_id_fkey';
            columns: ['refund_id'];
            isOneToOne: false;
            referencedRelation: 'refunds';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_refund_resolutions_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'shipment_refund_resolutions_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'shipment_refund_resolutions_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_refund_resolutions_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_refund_resolutions_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_refund_resolutions_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: true;
            referencedRelation: 'shipment_cancellation_operations';
            referencedColumns: ['shipment_id'];
          },
        ];
      };
      shipment_tracking_events: {
        Row: {
          carrier_name: string | null;
          dispute_id: string | null;
          event_at: string;
          event_type: Database['public']['Enums']['shipment_tracking_event_type'];
          id: string;
          location: string | null;
          polling_run_id: string | null;
          raw_status: string;
          received_at: string;
          shipment_id: string;
          status_description: string | null;
          webhook_delivery_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          carrier_name?: string | null;
          dispute_id?: string | null;
          event_at: string;
          event_type: Database['public']['Enums']['shipment_tracking_event_type'];
          id?: string;
          location?: string | null;
          polling_run_id?: string | null;
          raw_status: string;
          received_at?: string;
          shipment_id: string;
          status_description?: string | null;
          webhook_delivery_id?: string | null;
        };
        Update: {
          carrier_name?: string | null;
          dispute_id?: string | null;
          event_at?: string;
          event_type?: Database['public']['Enums']['shipment_tracking_event_type'];
          id?: string;
          location?: string | null;
          polling_run_id?: string | null;
          raw_status?: string;
          received_at?: string;
          shipment_id?: string;
          status_description?: string | null;
          webhook_delivery_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'shipment_tracking_events_dispute_id_fkey';
            columns: ['dispute_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['dispute_id'];
          },
          {
            foreignKeyName: 'shipment_tracking_events_dispute_id_fkey';
            columns: ['dispute_id'];
            isOneToOne: false;
            referencedRelation: 'disputes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_tracking_events_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['shipment_id'];
          },
          {
            foreignKeyName: 'shipment_tracking_events_shipment_id_fkey';
            columns: ['shipment_id'];
            isOneToOne: false;
            referencedRelation: 'shipments';
            referencedColumns: ['id'];
          },
        ];
      };
      shipments: {
        Row: {
          buyer_confirmed_at: string | null;
          carrier: string | null;
          claim_expires_at: string | null;
          claim_token: string | null;
          closed_at: string | null;
          completed_at: string | null;
          created_at: string;
          delivered_at: string | null;
          envia_shipment_id: string | null;
          id: string;
          label_generated_at: string | null;
          label_generation_state: string;
          label_provider_cost_cents: number | null;
          label_quote_carrier: string | null;
          label_quote_cost_cents: number | null;
          label_quote_input_hash: string | null;
          label_quote_rated_at: string | null;
          label_quote_reference: string | null;
          label_quote_service: string | null;
          label_url: string | null;
          last_tracked_at: string | null;
          order_id: string;
          origin_address: Json | null;
          origin_address_id: string | null;
          print_format: string | null;
          print_size: string | null;
          return_label_url: string | null;
          return_tracking_number: string | null;
          seller_id: string;
          service: string | null;
          shipped_at: string | null;
          shipping_cost_cents: number;
          shipping_evidence: Json | null;
          status: Database['public']['Enums']['order_status'];
          stripe_payment_intent_id: string | null;
          stripe_payout_id: string | null;
          stripe_transfer_id: string | null;
          tracking_number: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          buyer_confirmed_at?: string | null;
          carrier?: string | null;
          claim_expires_at?: string | null;
          claim_token?: string | null;
          closed_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          delivered_at?: string | null;
          envia_shipment_id?: string | null;
          id?: string;
          label_generated_at?: string | null;
          label_generation_state?: string;
          label_provider_cost_cents?: number | null;
          label_quote_carrier?: string | null;
          label_quote_cost_cents?: number | null;
          label_quote_input_hash?: string | null;
          label_quote_rated_at?: string | null;
          label_quote_reference?: string | null;
          label_quote_service?: string | null;
          label_url?: string | null;
          last_tracked_at?: string | null;
          order_id: string;
          origin_address?: Json | null;
          origin_address_id?: string | null;
          print_format?: string | null;
          print_size?: string | null;
          return_label_url?: string | null;
          return_tracking_number?: string | null;
          seller_id: string;
          service?: string | null;
          shipped_at?: string | null;
          shipping_cost_cents?: number;
          shipping_evidence?: Json | null;
          status?: Database['public']['Enums']['order_status'];
          stripe_payment_intent_id?: string | null;
          stripe_payout_id?: string | null;
          stripe_transfer_id?: string | null;
          tracking_number?: string | null;
          updated_at?: string;
        };
        Update: {
          buyer_confirmed_at?: string | null;
          carrier?: string | null;
          claim_expires_at?: string | null;
          claim_token?: string | null;
          closed_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          delivered_at?: string | null;
          envia_shipment_id?: string | null;
          id?: string;
          label_generated_at?: string | null;
          label_generation_state?: string;
          label_provider_cost_cents?: number | null;
          label_quote_carrier?: string | null;
          label_quote_cost_cents?: number | null;
          label_quote_input_hash?: string | null;
          label_quote_rated_at?: string | null;
          label_quote_reference?: string | null;
          label_quote_service?: string | null;
          label_url?: string | null;
          last_tracked_at?: string | null;
          order_id?: string;
          origin_address?: Json | null;
          origin_address_id?: string | null;
          print_format?: string | null;
          print_size?: string | null;
          return_label_url?: string | null;
          return_tracking_number?: string | null;
          seller_id?: string;
          service?: string | null;
          shipped_at?: string | null;
          shipping_cost_cents?: number;
          shipping_evidence?: Json | null;
          status?: Database['public']['Enums']['order_status'];
          stripe_payment_intent_id?: string | null;
          stripe_payout_id?: string | null;
          stripe_transfer_id?: string | null;
          tracking_number?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shipments_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['order_id'];
          },
          {
            foreignKeyName: 'shipments_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipments_origin_address_id_fkey';
            columns: ['origin_address_id'];
            isOneToOne: false;
            referencedRelation: 'addresses';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipments_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'shipments_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'shipments_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipments_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipments_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      system_logs: {
        Row: {
          created_at: string | null;
          id: string;
          level: string | null;
          message: string;
          metadata: Json | null;
          stack_trace: string | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          id?: string;
          level?: string | null;
          message: string;
          metadata?: Json | null;
          stack_trace?: string | null;
          user_id?: string | null;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          level?: string | null;
          message?: string;
          metadata?: Json | null;
          stack_trace?: string | null;
          user_id?: string | null;
        };
        Relationships: [];
      };
      system_settings: {
        Row: {
          checkout_recovery_enabled: boolean;
          envia_carrier: string | null;
          envia_print_format: string | null;
          envia_print_size: string | null;
          envia_service: string | null;
          id: number;
          insurance_rate: number;
          is_maintenance: boolean;
          listing_quote_reference_destination: Json | null;
          min_version_android: string;
          min_version_ios: string;
          novice_active_limit: number;
          novice_completed_threshold: number;
          order_expiration_hours: number;
          package_presets: NonNullable<Json>;
          preparing_expiration_hours: number;
          return_label_fee_cents: number;
          service_fee_pct: number;
          shipping_buffer_cents: number;
          trusted_active_limit: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          checkout_recovery_enabled?: boolean;
          envia_carrier?: string | null;
          envia_print_format?: string | null;
          envia_print_size?: string | null;
          envia_service?: string | null;
          id: number;
          insurance_rate: number;
          is_maintenance?: boolean;
          listing_quote_reference_destination?: Json | null;
          min_version_android?: string;
          min_version_ios?: string;
          novice_active_limit?: number;
          novice_completed_threshold?: number;
          order_expiration_hours?: number;
          package_presets?: NonNullable<Json>;
          preparing_expiration_hours?: number;
          return_label_fee_cents: number;
          service_fee_pct: number;
          shipping_buffer_cents: number;
          trusted_active_limit?: number;
          updated_at?: string;
        };
        Update: {
          checkout_recovery_enabled?: boolean;
          envia_carrier?: string | null;
          envia_print_format?: string | null;
          envia_print_size?: string | null;
          envia_service?: string | null;
          id?: number;
          insurance_rate?: number;
          is_maintenance?: boolean;
          listing_quote_reference_destination?: Json | null;
          min_version_android?: string;
          min_version_ios?: string;
          novice_active_limit?: number;
          novice_completed_threshold?: number;
          order_expiration_hours?: number;
          package_presets?: NonNullable<Json>;
          preparing_expiration_hours?: number;
          return_label_fee_cents?: number;
          service_fee_pct?: number;
          shipping_buffer_cents?: number;
          trusted_active_limit?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      webhook_dlq: {
        Row: {
          created_at: string;
          error_message: string;
          event_type: string;
          id: string;
          payload: NonNullable<Json>;
          resolved: boolean;
          resolved_at: string | null;
          resolved_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          error_message: string;
          event_type?: string;
          id?: string;
          payload: NonNullable<Json>;
          resolved?: boolean;
          resolved_at?: string | null;
          resolved_by?: string | null;
        };
        Update: {
          created_at?: string;
          error_message?: string;
          event_type?: string;
          id?: string;
          payload?: NonNullable<Json>;
          resolved?: boolean;
          resolved_at?: string | null;
          resolved_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'webhook_dlq_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'webhook_dlq_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'webhook_dlq_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'webhook_dlq_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'webhook_dlq_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      admin_connect_payout_release_view: {
        Row: {
          completed_at: string | null;
          days_since_completed: number | null;
          ineligible_reason: string | null;
          is_eligible: boolean | null;
          is_payout_overdue: boolean | null;
          is_retryable: boolean | null;
          latest_hold_note: string | null;
          latest_hold_noted_at: string | null;
          latest_hold_noted_by: string | null;
          order_id: string;
          payout_run_amount_cents: number | null;
          payout_run_failed_at: string | null;
          payout_run_failure_reason: string | null;
          payout_run_id: string | null;
          payout_run_paid_at: string | null;
          payout_run_status: string | null;
          release_amount_cents: number | null;
          requires_manual_review: boolean | null;
          retry_of_run_id: string | null;
          seller_id: string;
          seller_name: string | null;
          seller_payout_block_reason: string | null;
          shipment_id: string;
          status: Database['public']['Enums']['order_status'];
          stripe_account_id: string | null;
          stripe_onboarding_status:
            Database['public']['Enums']['stripe_onboarding_status'] | null;
          stripe_payment_intent_id: string | null;
          stripe_transfer_id: string | null;
          transfer_group: string | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: 'connect_payout_runs_retry_of_run_id_fkey';
            columns: ['retry_of_run_id'];
            isOneToOne: false;
            referencedRelation: 'admin_connect_payout_release_view';
            referencedColumns: ['payout_run_id'];
          },
          {
            foreignKeyName: 'connect_payout_runs_retry_of_run_id_fkey';
            columns: ['retry_of_run_id'];
            isOneToOne: false;
            referencedRelation: 'connect_payout_runs';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_admin_id_fkey';
            columns: ['latest_hold_noted_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_admin_id_fkey';
            columns: ['latest_hold_noted_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_admin_id_fkey';
            columns: ['latest_hold_noted_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_admin_id_fkey';
            columns: ['latest_hold_noted_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipment_payout_hold_notes_admin_id_fkey';
            columns: ['latest_hold_noted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipments_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['order_id'];
          },
          {
            foreignKeyName: 'shipments_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipments_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'shipments_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'shipments_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipments_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shipments_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      admin_disputes_monitor_view: {
        Row: {
          buyer_id: string | null;
          buyer_username: string | null;
          dispute_date: string | null;
          dispute_description_preview: string | null;
          dispute_id: string;
          dispute_status: Database['public']['Enums']['dispute_status'];
          order_id: string | null;
          order_status: Database['public']['Enums']['order_status'] | null;
          resolution_type: string | null;
          resolved_at: string | null;
          seller_id: string | null;
          seller_username: string | null;
          total_amount_cents: number | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
      admin_product_queue_view: {
        Row: {
          aspect_ratio: number;
          benchmark_score: number | null;
          category: string;
          condition: string;
          created_at: string;
          description: string;
          evidence: Json | null;
          id: string;
          images: string[];
          last_rejection_note: string | null;
          locked_at: string | null;
          locked_by: string | null;
          name: string;
          origin_zip: string | null;
          package_preset: string | null;
          price_cents: number;
          seller_id: string;
          shipping_cost_cents: number;
          shipping_payer: string;
          specifications: NonNullable<Json>;
          status: Database['public']['Enums']['product_status'];
          submitted_at: string;
          updated_at: string;
          usage: string;
          verification_id: string;
          views: number;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: 'product_verifications_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'product_verifications_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'product_verifications_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_verifications_locked_by_fkey';
            columns: ['locked_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_category_fkey';
            columns: ['category'];
            isOneToOne: false;
            referencedRelation: 'category_configurations';
            referencedColumns: ['category_name'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      admin_seller_onboarding_view: {
        Row: {
          charges_enabled: boolean | null;
          created_at: string;
          email: string | null;
          id: string;
          stripe_account_id: string | null;
          stripe_onboarding_status: Database['public']['Enums']['stripe_onboarding_status'];
          username: string | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
      admin_user_directory_view: {
        Row: {
          avatar_url: string | null;
          created_at: string;
          email: string | null;
          id: string;
          is_verified_seller: boolean;
          role: Database['public']['Enums']['user_role'] | null;
          status: Database['public']['Enums']['account_status'] | null;
          username: string | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
      products_public: {
        Row: {
          aspect_ratio: number;
          category: string;
          condition: string;
          created_at: string;
          description: string;
          fts: unknown;
          id: string;
          images: string[];
          name: string;
          price_cents: number;
          seller_id: string;
          specifications: NonNullable<Json>;
          status: Database['public']['Enums']['product_status'];
          usage: string;
          views: number;
        };
        ComputedFields: never;
        Insert: {
          aspect_ratio?: number | null;
          category?: string | null;
          condition?: string | null;
          created_at?: string | null;
          description?: string | null;
          fts?: unknown;
          id?: string | null;
          images?: string[] | null;
          name?: string | null;
          price_cents?: number | null;
          seller_id?: string | null;
          specifications?: Json | null;
          status?: Database['public']['Enums']['product_status'] | null;
          usage?: string | null;
          views?: number | null;
        };
        Update: {
          aspect_ratio?: number | null;
          category?: string | null;
          condition?: string | null;
          created_at?: string | null;
          description?: string | null;
          fts?: unknown;
          id?: string | null;
          images?: string[] | null;
          name?: string | null;
          price_cents?: number | null;
          seller_id?: string | null;
          specifications?: Json | null;
          status?: Database['public']['Enums']['product_status'] | null;
          usage?: string | null;
          views?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'products_category_fkey';
            columns: ['category'];
            isOneToOne: false;
            referencedRelation: 'category_configurations';
            referencedColumns: ['category_name'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      seller_trust_stats: {
        Row: {
          in_review_count: number | null;
          processed_count: number | null;
          rejected_count: number | null;
          seller_id: string;
          sold_count: number | null;
          total_listings: number | null;
          verified_count: number | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['buyer_id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_disputes_monitor_view';
            referencedColumns: ['seller_id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_seller_onboarding_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'admin_user_directory_view';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Functions: {
      fn_abort_payout_create_to_action_required: {
        Args: {
          p_claim_token?: string;
          p_expected_stage_version: number;
          p_reason: string;
          p_run_id: string;
        };
        Returns: boolean;
      };
      fn_acknowledge_shipment_late_carrier_activity: {
        Args: { p_admin_id: string; p_note: string; p_shipment_id: string };
        Returns: Json;
      };
      fn_acquire_connect_account_refresh: {
        Args: { p_source_event_id: string; p_stripe_account_id: string };
        Returns: number;
      };
      fn_acquire_cron_lease: {
        Args: { p_job: string };
        Returns: {
          acquired: boolean;
          lease_expires_at: string;
          lease_id: string;
        }[];
      };
      fn_admin_record_payout_hold_note: {
        Args: { p_admin_id: string; p_note: string; p_shipment_id: string };
        Returns: {
          admin_id: string;
          created_at: string;
          id: string;
          note: string;
          shipment_id: string;
        };
        SetofOptions: {
          from: '*';
          to: 'shipment_payout_hold_notes';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      fn_admin_restore_product: {
        Args: { p_product_id: string };
        Returns: boolean;
      };
      fn_admin_soft_delete_product: {
        Args: { p_product_id: string; p_reason: string };
        Returns: boolean;
      };
      fn_admin_toggle_verified_seller: {
        Args: { p_is_verified: boolean; p_target_user_id: string };
        Returns: boolean;
      };
      fn_admin_update_user_status: {
        Args: {
          p_new_status: Database['public']['Enums']['account_status'];
          p_reason: string;
          p_target_user_id: string;
        };
        Returns: boolean;
      };
      fn_append_connect_payout_event: {
        Args: {
          p_connect_payout_run_id: string;
          p_event_type: string;
          p_failure_balance_transaction?: string;
          p_failure_code?: string;
          p_failure_message?: string;
          p_observed_payout_status: string;
          p_stripe_created: string;
          p_stripe_event_id: string;
          p_stripe_payout_id: string;
        };
        Returns: boolean;
      };
      fn_apply_shipment_cancellation_refund_event: {
        Args: {
          p_amount_cents: number;
          p_failure_reason?: string;
          p_payment_intent_id: string;
          p_refund_id: string;
          p_shipment_id: string;
          p_status: string;
          p_stripe_created?: string;
          p_stripe_event_id?: string;
        };
        Returns: Json;
      };
      fn_atomic_payout_resume_mapping: {
        Args: {
          p_expected_parent_payout_id: string;
          p_expected_parent_version: number;
          p_expected_stage: string;
          p_expected_status: string;
          p_expected_version: number;
          p_mode: string;
          p_parent_run_id: string;
          p_run_id: string;
          p_shipment_ids: string[];
        };
        Returns: number;
      };
      fn_begin_manual_payout_create_fence: {
        Args: { p_run_id: string };
        Returns: number;
      };
      fn_begin_payout_create_fence: {
        Args: {
          p_claim_token: string;
          p_expected_stage_version: number;
          p_run_id: string;
        };
        Returns: number;
      };
      fn_begin_shipment_transfer: {
        Args: {
          p_expected_stage_version: number;
          p_run_id: string;
          p_shipment_id: string;
        };
        Returns: Json;
      };
      fn_block_payout_run_for_account_actionability: {
        Args: {
          p_blocked_reason: string;
          p_claim_token: string;
          p_expected_stage_version: number;
          p_run_id: string;
        };
        Returns: boolean;
      };
      fn_buyer_submit_return_evidence: {
        Args: { p_dispute_id: string; p_images: string[] };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_cancel_shipment: {
        Args: {
          p_cancellation_loss_cents?: number;
          p_cancelled_by_role: string;
          p_reason: string;
          p_shipment_id: string;
        };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_claim_account_closures: {
        Args: { p_limit: number; p_max_attempts: number; p_min_idle: string };
        Returns: {
          attempts: number;
          closed_at: string;
          last_error: string;
          storage_cleanup: string;
          stripe_account_cleanup: string;
          stripe_account_id: string;
          stripe_customer_cleanup: string;
          stripe_customer_id: string;
          updated_at: string;
          user_id: string;
        }[];
      };
      fn_claim_awaiting_balance_payout_run: {
        Args: { p_lease_seconds?: number };
        Returns: {
          actor_id: string;
          amount_cents: number;
          claim_expires_at: string;
          claim_token: string;
          idempotency_key: string;
          run_id: string;
          seller_id: string;
          shipment_ids: string[];
          stage_version: number;
        }[];
      };
      fn_claim_checkout_recovery_shells: {
        Args: {
          p_claim_scope?: string;
          p_limit?: number;
          p_stripe_payment_intent_id?: string;
        };
        Returns: {
          stripe_charge_id: string;
          stripe_payment_intent_id: string;
        }[];
      };
      fn_claim_envia_webhook_delivery: {
        Args: {
          p_delivery_id: string;
          p_event_name: string;
          p_payload_sha256: string;
        };
        Returns: {
          id: string;
          kind: string;
        }[];
      };
      fn_claim_overdue_payout_refund: {
        Args: { p_admin_id: string; p_shipment_id: string };
        Returns: Json;
      };
      fn_claim_payout_create_reconciliation: {
        Args: { p_grace_seconds?: number };
        Returns: {
          actor_id: string;
          amount_cents: number;
          claim_expires_at: string;
          claim_token: string;
          idempotency_key: string;
          payout_create_attempted_at: string;
          run_id: string;
          seller_id: string;
          stage_version: number;
          stripe_account_id: string;
        }[];
      };
      fn_claim_push_deliveries: {
        Args: { p_limit: number; p_max_age?: string };
        Returns: {
          action_path: string;
          channel: string;
          claim_token: string;
          delivery_id: string;
          event_kind: string;
          event_payload: Json;
          expo_token: string;
          locale: string;
          message: string;
          notification_id: string;
          platform: string;
          title: string;
        }[];
      };
      fn_claim_shipment_cancellation: {
        Args: {
          p_actor_id: string;
          p_order_id: string;
          p_reason: string;
          p_shipment_id: string;
          p_source: string;
        };
        Returns: Json;
      };
      fn_claim_shipment_label: {
        Args: {
          p_origin_address_id: string;
          p_seller_id: string;
          p_shipment_id: string;
        };
        Returns: Json;
      };
      fn_claim_stripe_fee_reconciliation_jobs_leased: {
        Args: { p_limit?: number; p_max_attempts?: number };
        Returns: {
          attempt_count: number;
          claim_expires_at: string;
          claim_token: string;
          created_at: string;
          id: string;
          last_error: string;
          next_retry_at: string;
          order_id: string;
          status: string;
          stripe_payment_intent_id: string;
          updated_at: string;
        }[];
      };
      fn_close_account: { Args: { p_user_id: string }; Returns: Json };
      fn_commit_connect_account_refresh: {
        Args: {
          p_blocked_reason: string;
          p_current_currency: string;
          p_current_default_for_currency: boolean;
          p_current_external_account_id: string;
          p_current_external_account_status: string;
          p_expected_generation: number;
          p_is_actionable: boolean;
          p_mxn_default_count: number;
          p_payout_schedule_interval: string;
          p_payouts_enabled: boolean;
          p_source_event_id: string;
          p_stripe_account_id: string;
        };
        Returns: boolean;
      };
      fn_complete_overdue_payout_refund: {
        Args: { p_shipment_id: string };
        Returns: Json;
      };
      fn_complete_payout_create_fence: {
        Args: {
          p_claim_token?: string;
          p_expected_stage_version: number;
          p_run_id: string;
          p_stripe_payout_id: string;
        };
        Returns: boolean;
      };
      fn_complete_shipment_transfer: {
        Args: {
          p_expected_stage_version: number;
          p_run_id: string;
          p_shipment_id: string;
          p_stripe_transfer_id: string;
          p_transfer_token: string;
        };
        Returns: boolean;
      };
      fn_complete_stripe_fee_reconciliation_job_leased: {
        Args: {
          p_actual_stripe_fee_cents: number;
          p_claim_token: string;
          p_job_id: string;
          p_reconciled_at: string;
        };
        Returns: boolean;
      };
      fn_confirm_shipment_delivery: {
        Args: {
          p_actor_id: string;
          p_idempotency_key: string;
          p_shipment_id: string;
          p_source: string;
        };
        Returns: {
          completion_source: string;
          error: string;
          idempotent: boolean;
          success: boolean;
        }[];
      };
      fn_create_shipment_from_payment: {
        Args: {
          p_amount_received: number;
          p_metadata: Json;
          p_stripe_payment_intent_id: string;
        };
        Returns: Json;
      };
      fn_create_shipments_from_single_payment: {
        Args: {
          p_allocation: Json;
          p_amount_received: number;
          p_stripe_charge_id: string;
          p_stripe_payment_intent_id: string;
          p_transfer_group: string;
        };
        Returns: Json;
      };
      fn_cron_dispute_payout_timeout: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      fn_cron_dispute_shipping_timeout: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      fn_cron_health: {
        Args: Record<PropertyKey, never>;
        Returns: {
          active: boolean;
          first_seen_at: string;
          jobname: string;
          last_http_error: string;
          last_http_failed_at: string;
          last_http_status: number;
          last_start: string;
          last_status: string;
          schedule: string;
        }[];
      };
      fn_cron_return_delivery_timeout: {
        Args: Record<PropertyKey, never>;
        Returns: {
          total_errors: number;
          total_processed: number;
        }[];
      };
      fn_cron_watch_mark_reported: { Args: { p_jobs: Json }; Returns: number };
      fn_cron_watch_sync: {
        Args: { p_jobs: Json };
        Returns: {
          action: string;
          jobname: string;
          reason: string;
        }[];
      };
      fn_current_account_is_active: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      fn_decide_rejected_payout_stage_park: {
        Args: {
          p_failure_reason: string;
          p_payout_id: string;
          p_run_id: string;
          p_target_stage: string;
        };
        Returns: string;
      };
      fn_defer_awaiting_balance_run: {
        Args: {
          p_backoff_seconds: number;
          p_claim_token: string;
          p_expected_stage_version: number;
          p_run_id: string;
        };
        Returns: boolean;
      };
      fn_delete_ops_failures: { Args: { p_ids: number[] }; Returns: number };
      fn_enqueue_stripe_fee_reconciliation_job: {
        Args: { p_order_id: string; p_stripe_payment_intent_id: string };
        Returns: boolean;
      };
      fn_escalate_shipment_cancellation: {
        Args: { p_reason: string; p_shipment_id: string };
        Returns: Json;
      };
      fn_fail_payout_create_from_fence: {
        Args: {
          p_claim_token?: string;
          p_expected_stage_version: number;
          p_failure_reason: string;
          p_run_id: string;
        };
        Returns: boolean;
      };
      fn_finalize_checkout_recovery: {
        Args: {
          p_stripe_payment_intent_id: string;
          p_stripe_refund_id: string;
        };
        Returns: Json;
      };
      fn_finalize_shipment_label: {
        Args: {
          p_carrier: string;
          p_claim_token: string;
          p_envia_shipment_id: string;
          p_label_url: string;
          p_print_format: string;
          p_print_size: string;
          p_provider_cost_cents: number;
          p_service: string;
          p_shipment_id: string;
          p_tracking_number: string;
        };
        Returns: boolean;
      };
      fn_get_admin_payout_queue: {
        Args: {
          p_bucket?: string;
          p_page?: number;
          p_scope?: string;
          p_search?: string;
        };
        Returns: Json;
      };
      fn_get_connect_account_actionability: {
        Args: { p_stripe_account_id: string };
        Returns: {
          blocked_reason: string;
          is_actionable: boolean;
        }[];
      };
      fn_get_connect_account_sync_state: {
        Args: { p_stripe_account_id: string; p_stripe_event_ids: string[] };
        Returns: {
          current_external_account_id: string;
          is_actionable: boolean;
          recorded_event_count: number;
          refresh_pending: boolean;
        }[];
      };
      fn_get_location_by_zip: {
        Args: { p_zip: string };
        Returns: {
          city: string;
          districts: string[];
          state_code: string;
          state_name: string;
        }[];
      };
      fn_get_shipment_cancellation_recovery: {
        Args: { p_shipment_id: string };
        Returns: Json;
      };
      fn_get_shipment_cancellation_summary: {
        Args: { p_shipment_id: string };
        Returns: {
          refund_state: string;
          refund_updated_at: string;
          source: string;
        }[];
      };
      fn_get_shipment_carrier_cancellation: {
        Args: { p_shipment_id: string };
        Returns: Json;
      };
      fn_lease_overdue_refund_replay: {
        Args: { p_shipment_id: string };
        Returns: Json;
      };
      fn_list_capped_account_closures: {
        Args: { p_limit: number; p_max_attempts: number };
        Returns: {
          attempts: number;
          user_id: string;
        }[];
      };
      fn_list_evidence_purge_candidates: {
        Args: { p_limit: number };
        Returns: {
          object_names: string[];
          order_id: string;
        }[];
      };
      fn_list_ops_failures: {
        Args: { p_limit: number };
        Returns: {
          code: string;
          context: Json;
          id: number;
          occurred_at: string;
          source: string;
        }[];
      };
      fn_list_push_receipts_due: {
        Args: { p_limit: number };
        Returns: {
          delivery_id: string;
          ticket_id: string;
        }[];
      };
      fn_list_shipment_cancellation_reviews: {
        Args: Record<PropertyKey, never>;
        Returns: {
          carrier: string;
          carrier_cancellation_outcome: string;
          label_provider_cost_cents: number;
          order_id: string;
          review_reason: string;
          review_required_at: string;
          seller_id: string;
          shipment_id: string;
          tracking_number: string;
        }[];
      };
      fn_list_shipment_label_reconciliations: {
        Args: Record<PropertyKey, never>;
        Returns: {
          buyer_id: string;
          buyer_name: string;
          claim_expires_at: string;
          destination_city: string;
          destination_postal_code: string;
          label_generation_state: string;
          last_label_event_at: string;
          order_id: string;
          origin_city: string;
          origin_postal_code: string;
          quote_carrier: string;
          quote_cost_cents: number;
          quote_rated_at: string;
          quote_service: string;
          seller_id: string;
          seller_name: string;
          shipment_created_at: string;
          shipment_id: string;
          stuck_at: string;
        }[];
      };
      fn_list_shipment_late_carrier_activity: {
        Args: Record<PropertyKey, never>;
        Returns: {
          carrier: string;
          late_carrier_activity_at: string;
          late_carrier_activity_event_type: Database['public']['Enums']['shipment_tracking_event_type'];
          order_id: string;
          refund_status: string;
          seller_id: string;
          shipment_id: string;
          shipment_status: Database['public']['Enums']['order_status'];
          source: string;
          tracking_number: string;
        }[];
      };
      fn_list_shipment_refund_problems: {
        Args: Record<PropertyKey, never>;
        Returns: {
          amount_owed_cents: number;
          buyer_id: string;
          kind: string;
          order_id: string;
          payment_intent_id: string;
          refund_failure_reason: string;
          refund_id: string;
          shipment_id: string;
          shipment_status: string;
          since: string;
        }[];
      };
      fn_lock_dispute: {
        Args: { p_dispute_id: string };
        Returns: {
          locked_at: string;
          locker_name: string;
          success: boolean;
        }[];
      };
      fn_lock_product: {
        Args: { p_product_id: string; p_verification_id: string };
        Returns: {
          locked_at: string;
          locked_by_username: string;
          success: boolean;
        }[];
      };
      fn_log_return_payment: {
        Args: { p_amount: number; p_dispute_id: string; p_stripe_id: string };
        Returns: undefined;
      };
      fn_mark_checkout_recovery_reconciliation_needed: {
        Args: { p_error: string; p_stripe_payment_intent_id: string };
        Returns: undefined;
      };
      fn_mark_checkout_recovery_retry: {
        Args: { p_error: string; p_stripe_payment_intent_id: string };
        Returns: undefined;
      };
      fn_mark_evidence_purged: {
        Args: { p_order_id: string };
        Returns: boolean;
      };
      fn_mark_payout_run_reconciliation_needed: {
        Args: { p_failure_reason: string; p_run_id: string };
        Returns: boolean;
      };
      fn_mark_payout_run_sync_failed: {
        Args: {
          p_failure_reason: string;
          p_run_id: string;
          p_stripe_payout_id: string;
        };
        Returns: boolean;
      };
      fn_mark_return_delivered: {
        Args: { p_dispute_id: string };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_mark_shipment_cancellation_review: {
        Args: {
          p_claim_token: string;
          p_reason: string;
          p_shipment_id: string;
        };
        Returns: Json;
      };
      fn_mark_shipment_delivered: {
        Args: { p_shipment_id: string };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_mark_shipment_label_orphan: {
        Args: {
          p_claim_token: string;
          p_error_class: string;
          p_shipment_id: string;
        };
        Returns: boolean;
      };
      fn_mark_shipment_label_rejected: {
        Args: {
          p_claim_token: string;
          p_error_class: string;
          p_shipment_id: string;
        };
        Returns: boolean;
      };
      fn_mark_shipment_label_sent: {
        Args: { p_claim_token: string; p_shipment_id: string };
        Returns: boolean;
      };
      fn_mark_webhook_delivery: {
        Args: { p_delivery_id: string; p_error_code: string; p_state: string };
        Returns: undefined;
      };
      fn_notify_label_deadline_reminders: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      fn_notify_product_available: {
        Args: { p_product_ids: string[] };
        Returns: undefined;
      };
      fn_notify_product_interest: {
        Args: { p_favoriter_id: string; p_product_id: string };
        Returns: undefined;
      };
      fn_notify_shipment_milestone: {
        Args: { p_event_kind: string; p_shipment_id: string };
        Returns: undefined;
      };
      fn_open_shipment_dispute: {
        Args: {
          p_buyer_id: string;
          p_description: string;
          p_evidence: Json;
          p_order_id: string;
          p_reason: Database['public']['Enums']['dispute_reason'];
          p_shipment_id: string;
        };
        Returns: {
          dispute_id: string;
          error_code: string;
        }[];
      };
      fn_park_payout_run_from_fence: {
        Args: { p_expected_stage_version: number; p_run_id: string };
        Returns: {
          outcome: string;
          stage_version: number;
        }[];
      };
      fn_persist_shipment_label_quote: {
        Args: {
          p_carrier: string;
          p_claim_token: string;
          p_input_hash: string;
          p_quote_cost_cents: number;
          p_quote_reference: string;
          p_service: string;
          p_shipment_id: string;
        };
        Returns: boolean;
      };
      fn_product_seller_payment_readiness: {
        Args: { p_product_ids: string[] };
        Returns: {
          product_id: string;
          seller_accepts_payments: boolean;
        }[];
      };
      fn_project_payout_run_stage: {
        Args: { p_payout_id: string; p_run_id: string; p_target_stage: string };
        Returns: boolean;
      };
      fn_project_payout_run_terminal: {
        Args: {
          p_failure_reason?: string;
          p_occurred_at: string;
          p_payout_id: string;
          p_run_id: string;
          p_target_status: string;
        };
        Returns: boolean;
      };
      fn_purge_push_deliveries: { Args: { p_limit: number }; Returns: number };
      fn_reconcile_shipment_label: {
        Args: {
          p_actor_id: string;
          p_carrier: string;
          p_envia_shipment_id: string;
          p_label_url: string;
          p_note?: string;
          p_print_format: string;
          p_print_size: string;
          p_provider_cost_cents: number;
          p_service: string;
          p_shipment_id: string;
          p_tracking_number: string;
        };
        Returns: boolean;
      };
      fn_record_closure_attempt: {
        Args: {
          p_count_attempt: boolean;
          p_last_error: string;
          p_user_id: string;
        };
        Returns: undefined;
      };
      fn_record_closure_cleanup_step: {
        Args: { p_state: string; p_step: string; p_user_id: string };
        Returns: undefined;
      };
      fn_record_connect_account_event: {
        Args: {
          p_event_type: string;
          p_external_account_id?: string;
          p_external_account_status?: string;
          p_payouts_enabled?: boolean;
          p_stripe_account_id: string;
          p_stripe_created: string;
          p_stripe_event_id: string;
        };
        Returns: boolean;
      };
      fn_record_dispute_refund: {
        Args: { p_dispute_id: string; p_stripe_refund_id: string };
        Returns: {
          error_code: string;
          success: boolean;
        }[];
      };
      fn_record_push_receipts: { Args: { p_receipts: Json }; Returns: Json };
      fn_record_push_results: { Args: { p_results: Json }; Returns: Json };
      fn_record_shipment_cancellation_refund: {
        Args: {
          p_amount_cents: number;
          p_failure_reason?: string;
          p_payment_intent_id: string;
          p_refund_id: string;
          p_shipment_id: string;
          p_status: string;
          p_stripe_created?: string;
          p_stripe_event_id?: string;
        };
        Returns: Json;
      };
      fn_record_shipment_carrier_cancellation: {
        Args: {
          p_balance_returned?: boolean;
          p_balance_returned_at?: string;
          p_claim_token: string;
          p_outcome: string;
          p_shipment_id: string;
        };
        Returns: Json;
      };
      fn_record_tracking_event: {
        Args: {
          p_carrier_name: string;
          p_dispute_id: string;
          p_event_at: string;
          p_event_type: Database['public']['Enums']['shipment_tracking_event_type'];
          p_location: string;
          p_polling_run_id: string;
          p_raw_status: string;
          p_shipment_id: string;
          p_status_description: string;
          p_transition: Database['public']['Enums']['order_status'];
          p_webhook_delivery_id: string;
        };
        Returns: Json;
      };
      fn_register_push_token: {
        Args: { p_locale: string; p_platform: string; p_token: string };
        Returns: undefined;
      };
      fn_release_cron_lease: {
        Args: { p_job: string; p_lease_id: string };
        Returns: boolean;
      };
      fn_release_listings: {
        Args: {
          p_only_expired: boolean;
          p_only_reserved: boolean;
          p_product_ids: string[];
        };
        Returns: string[];
      };
      fn_release_payout_claim: {
        Args: { p_claim_token: string; p_run_id: string };
        Returns: boolean;
      };
      fn_release_products: {
        Args: { p_product_ids: string[] };
        Returns: {
          success: boolean;
        }[];
      };
      fn_release_shipment_funds: {
        Args: { p_shipment_id: string };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_reserve_products: {
        Args: { p_buyer_id: string; p_product_ids: string[] };
        Returns: {
          error_message: string;
          success: boolean;
          total_price_cents: number;
        }[];
      };
      fn_resolve_dispute_to_buyer: {
        Args: { p_admin_note: string; p_dispute_id: string };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_resolve_dispute_to_buyer_as_admin: {
        Args: {
          p_admin_id: string;
          p_admin_note: string;
          p_dispute_id: string;
        };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_resolve_dispute_to_seller: {
        Args: { p_admin_note: string; p_dispute_id: string };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_resolve_dispute_to_seller_as_admin: {
        Args: {
          p_admin_id: string;
          p_admin_note: string;
          p_dispute_id: string;
        };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_resolve_product_verdict: {
        Args: {
          p_private_note?: string;
          p_product_id: string;
          p_public_note?: string;
          p_verdict: string;
          p_verification_id: string;
        };
        Returns: boolean;
      };
      fn_resolve_shipment_cancellation_refund: {
        Args: {
          p_admin_id: string;
          p_reference: string;
          p_shipment_id: string;
        };
        Returns: Json;
      };
      fn_resolve_shipment_cancellation_review: {
        Args: {
          p_admin_id: string;
          p_note: string;
          p_resolution: string;
          p_shipment_id: string;
        };
        Returns: Json;
      };
      fn_resolve_shipment_label_reconciliation: {
        Args: {
          p_actor_id: string;
          p_envia_shipment_id?: string;
          p_label_url?: string;
          p_note: string;
          p_provider_cost_cents?: number;
          p_resolution: string;
          p_shipment_id: string;
          p_tracking_number?: string;
        };
        Returns: Json;
      };
      fn_seller_initiate_return_label: {
        Args: { p_caller_id: string; p_dispute_id: string };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_seller_submit_return_evidence: {
        Args: {
          p_dispute_id: string;
          p_images: string[];
          p_video_url?: string;
        };
        Returns: {
          error_message: string;
          success: boolean;
        }[];
      };
      fn_set_checkout_recovery_charge_evidence: {
        Args: {
          p_stripe_charge_id: string;
          p_stripe_payment_intent_id: string;
        };
        Returns: string;
      };
      fn_start_shipment_cancellation: {
        Args: { p_claim_token: string; p_shipment_id: string };
        Returns: boolean;
      };
      fn_start_shipment_cancellation_refund: {
        Args: {
          p_cancellation_loss_cents?: number;
          p_claim_token: string;
          p_refund_request: Json;
          p_shipment_id: string;
        };
        Returns: Json;
      };
      fn_submit_product_verification: {
        Args: {
          p_benchmark_score?: number;
          p_performance_paths?: string[];
          p_physical_paths: string[];
          p_product_id: string;
        };
        Returns: string;
      };
      fn_transition_payout_release_stage: {
        Args: {
          p_claim_token?: string;
          p_expected_stage_version: number;
          p_last_error?: string;
          p_run_id: string;
          p_target_stage: string;
        };
        Returns: number;
      };
      fn_transition_stripe_fee_reconciliation_job_leased: {
        Args: {
          p_claim_token: string;
          p_job_id: string;
          p_last_error?: string;
          p_next_retry_at?: string;
          p_outcome: string;
        };
        Returns: boolean;
      };
      fn_unlock_dispute: { Args: { p_dispute_id: string }; Returns: boolean };
      fn_unlock_product: { Args: { p_product_id: string }; Returns: boolean };
      fn_unregister_push_token: {
        Args: { p_token: string };
        Returns: undefined;
      };
      fn_upsert_checkout_recovery_shell: {
        Args: {
          p_charged_amount_cents: number;
          p_reason: string;
          p_source_metadata: Json;
          p_stripe_charge_id?: string;
          p_stripe_payment_intent_id: string;
        };
        Returns: Json;
      };
      fn_verify_payout_claim: {
        Args: {
          p_claim_token: string;
          p_expected_stage_version: number;
          p_run_id: string;
        };
        Returns: boolean;
      };
      get_profile_stats: { Args: { target_user_id: string }; Returns: Json };
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean };
    };
    Enums: {
      account_status: 'active' | 'suspended' | 'banned';
      dispute_reason:
        'damaged' | 'not_working' | 'wrong_item' | 'incomplete' | 'other';
      dispute_status:
        | 'open'
        | 'under_review'
        | 'waiting_return'
        | 'resolved'
        | 'rejected'
        | 'return_shipped'
        | 'return_delivered';
      notification_event_kind:
        | 'order.payment_confirmed'
        | 'shipment.cancelled'
        | 'shipment.refund_failed'
        | 'dispute.opened'
        | 'dispute.verdict'
        | 'product.approved'
        | 'product.approved_with_note'
        | 'product.rejected'
        | 'return.seller_evidence_submitted'
        | 'return.delivered'
        | 'product.available'
        | 'product.interest'
        | 'shipment.in_transit'
        | 'shipment.delivered'
        | 'shipment.funds_released'
        | 'shipment.refunded'
        | 'shipment.label_deadline'
        | 'shipment.payout_blocked';
      order_status:
        | 'pending'
        | 'paid'
        | 'preparing'
        | 'shipped'
        | 'delivered'
        | 'completed'
        | 'cancelled'
        | 'dispute'
        | 'refunded';
      product_status:
        | 'pending_verification'
        | 'in_review'
        | 'verified'
        | 'sold'
        | 'rejected'
        | 'hidden'
        | 'reserved'
        | 'in_dispute';
      product_verification_decision: 'approved' | 'rejected';
      refund_purpose:
        'cancellation' | 'overdue_payout' | 'dispute' | 'checkout_recovery';
      refund_status:
        'pending' | 'requires_action' | 'succeeded' | 'failed' | 'canceled';
      report_outcome:
        'dismissed' | 'warned' | 'listing_removed' | 'account_suspended';
      report_reason:
        | 'fraud'
        | 'counterfeit_or_misdescribed'
        | 'prohibited_item'
        | 'offensive_content'
        | 'harassment'
        | 'spam'
        | 'other';
      report_status: 'open' | 'resolved';
      shipment_tracking_event_type:
        | 'created'
        | 'information'
        | 'in_transit'
        | 'delivered'
        | 'exception'
        | 'returned';
      stripe_onboarding_status: 'pending' | 'complete' | 'rejected';
      user_role: 'user' | 'admin';
      verification_evidence_kind: 'physical' | 'performance';
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  'public'
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] &
        DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] &
        DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema['CompositeTypes']
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      account_status: ['active', 'suspended', 'banned'],
      dispute_reason: [
        'damaged',
        'not_working',
        'wrong_item',
        'incomplete',
        'other',
      ],
      dispute_status: [
        'open',
        'under_review',
        'waiting_return',
        'resolved',
        'rejected',
        'return_shipped',
        'return_delivered',
      ],
      notification_event_kind: [
        'order.payment_confirmed',
        'shipment.cancelled',
        'shipment.refund_failed',
        'dispute.opened',
        'dispute.verdict',
        'product.approved',
        'product.approved_with_note',
        'product.rejected',
        'return.seller_evidence_submitted',
        'return.delivered',
        'product.available',
        'product.interest',
        'shipment.in_transit',
        'shipment.delivered',
        'shipment.funds_released',
        'shipment.refunded',
        'shipment.label_deadline',
        'shipment.payout_blocked',
      ],
      order_status: [
        'pending',
        'paid',
        'preparing',
        'shipped',
        'delivered',
        'completed',
        'cancelled',
        'dispute',
        'refunded',
      ],
      product_status: [
        'pending_verification',
        'in_review',
        'verified',
        'sold',
        'rejected',
        'hidden',
        'reserved',
        'in_dispute',
      ],
      product_verification_decision: ['approved', 'rejected'],
      refund_purpose: [
        'cancellation',
        'overdue_payout',
        'dispute',
        'checkout_recovery',
      ],
      refund_status: [
        'pending',
        'requires_action',
        'succeeded',
        'failed',
        'canceled',
      ],
      report_outcome: [
        'dismissed',
        'warned',
        'listing_removed',
        'account_suspended',
      ],
      report_reason: [
        'fraud',
        'counterfeit_or_misdescribed',
        'prohibited_item',
        'offensive_content',
        'harassment',
        'spam',
        'other',
      ],
      report_status: ['open', 'resolved'],
      shipment_tracking_event_type: [
        'created',
        'information',
        'in_transit',
        'delivered',
        'exception',
        'returned',
      ],
      stripe_onboarding_status: ['pending', 'complete', 'rejected'],
      user_role: ['user', 'admin'],
      verification_evidence_kind: ['physical', 'performance'],
    },
  },
} as const;
