export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      app_config: {
        Row: {
          key: string
          value: string
        }
        Insert: {
          key: string
          value: string
        }
        Update: {
          key?: string
          value?: string
        }
        Relationships: []
      }
      chore_members: {
        Row: {
          chore_id: string
          created_at: string
          id: string
          member_id: string
          rotation_order: number
        }
        Insert: {
          chore_id: string
          created_at?: string
          id?: string
          member_id: string
          rotation_order: number
        }
        Update: {
          chore_id?: string
          created_at?: string
          id?: string
          member_id?: string
          rotation_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "chore_members_chore_id_fkey"
            columns: ["chore_id"]
            isOneToOne: false
            referencedRelation: "chores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chore_members_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      chore_occurrences: {
        Row: {
          chore_id: string
          created_at: string
          done_at: string | null
          due_date: string
          id: string
          member_id: string
          status: string
          updated_at: string
        }
        Insert: {
          chore_id: string
          created_at?: string
          done_at?: string | null
          due_date: string
          id?: string
          member_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          chore_id?: string
          created_at?: string
          done_at?: string | null
          due_date?: string
          id?: string
          member_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "chore_occurrences_chore_id_fkey"
            columns: ["chore_id"]
            isOneToOne: false
            referencedRelation: "chores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chore_occurrences_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      chores: {
        Row: {
          active: boolean
          assignees_per_occurrence: number
          assignment_mode: string
          created_at: string
          created_by: string
          description: string | null
          due_on: string | null
          frequency: string
          id: string
          monthday: number | null
          rotation_pointer: number
          title: string
          updated_at: string
          weekday: number | null
        }
        Insert: {
          active?: boolean
          assignees_per_occurrence?: number
          assignment_mode: string
          created_at?: string
          created_by?: string
          description?: string | null
          due_on?: string | null
          frequency: string
          id?: string
          monthday?: number | null
          rotation_pointer?: number
          title: string
          updated_at?: string
          weekday?: number | null
        }
        Update: {
          active?: boolean
          assignees_per_occurrence?: number
          assignment_mode?: string
          created_at?: string
          created_by?: string
          description?: string | null
          due_on?: string | null
          frequency?: string
          id?: string
          monthday?: number | null
          rotation_pointer?: number
          title?: string
          updated_at?: string
          weekday?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "chores_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      diwaniya: {
        Row: {
          approval_threshold: number
          base_split: number
          benefit_collector_name: string | null
          benefit_iban: string | null
          benefit_phone: string | null
          created_at: string
          id: string
          location_address: string | null
          location_area: string | null
          location_block: string | null
          location_lat: number | null
          location_lng: number | null
          location_name: string | null
          location_road: string | null
          member_target: number
          name: string
          singleton: boolean
          updated_at: string
          vote_majority: number
        }
        Insert: {
          approval_threshold?: number
          base_split?: number
          benefit_collector_name?: string | null
          benefit_iban?: string | null
          benefit_phone?: string | null
          created_at?: string
          id?: string
          location_address?: string | null
          location_area?: string | null
          location_block?: string | null
          location_lat?: number | null
          location_lng?: number | null
          location_name?: string | null
          location_road?: string | null
          member_target?: number
          name?: string
          singleton?: boolean
          updated_at?: string
          vote_majority?: number
        }
        Update: {
          approval_threshold?: number
          base_split?: number
          benefit_collector_name?: string | null
          benefit_iban?: string | null
          benefit_phone?: string | null
          created_at?: string
          id?: string
          location_address?: string | null
          location_area?: string | null
          location_block?: string | null
          location_lat?: number | null
          location_lng?: number | null
          location_name?: string | null
          location_road?: string | null
          member_target?: number
          name?: string
          singleton?: boolean
          updated_at?: string
          vote_majority?: number
        }
        Relationships: []
      }
      electricity_photos: {
        Row: {
          created_at: string
          created_by: string
          id: string
          object_path: string
          reading_id: string
          url: string
        }
        Insert: {
          created_at?: string
          created_by?: string
          id?: string
          object_path: string
          reading_id: string
          url: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          object_path?: string
          reading_id?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "electricity_photos_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "electricity_photos_reading_id_fkey"
            columns: ["reading_id"]
            isOneToOne: false
            referencedRelation: "electricity_readings"
            referencedColumns: ["id"]
          },
        ]
      }
      electricity_readings: {
        Row: {
          amount: number | null
          created_at: string
          created_by: string
          id: string
          meter_reading: number
          month: string
          note: string | null
          rate: number
          spending_id: string | null
          updated_at: string
          usage_kwh: number | null
        }
        Insert: {
          amount?: number | null
          created_at?: string
          created_by?: string
          id?: string
          meter_reading: number
          month: string
          note?: string | null
          rate: number
          spending_id?: string | null
          updated_at?: string
          usage_kwh?: number | null
        }
        Update: {
          amount?: number | null
          created_at?: string
          created_by?: string
          id?: string
          meter_reading?: number
          month?: string
          note?: string | null
          rate?: number
          spending_id?: string | null
          updated_at?: string
          usage_kwh?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "electricity_readings_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "electricity_readings_spending_id_fkey"
            columns: ["spending_id"]
            isOneToOne: false
            referencedRelation: "spending"
            referencedColumns: ["id"]
          },
        ]
      }
      event_rsvps: {
        Row: {
          created_at: string
          event_id: string
          id: string
          member_id: string
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          event_id: string
          id?: string
          member_id?: string
          status: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          event_id?: string
          id?: string
          member_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_rsvps_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_rsvps_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      events: {
        Row: {
          created_at: string
          created_by: string
          id: string
          note: string | null
          place_from_diwaniya: boolean
          place_text: string | null
          starts_at: string
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string
          id?: string
          note?: string | null
          place_from_diwaniya?: boolean
          place_text?: string | null
          starts_at: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          note?: string | null
          place_from_diwaniya?: boolean
          place_text?: string | null
          starts_at?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "events_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      food_places: {
        Row: {
          area: string | null
          category: string | null
          created_at: string
          id: string
          maps_url: string | null
          name: string
          note: string | null
          phone: string | null
          updated_at: string
          whatsapp: string | null
        }
        Insert: {
          area?: string | null
          category?: string | null
          created_at?: string
          id?: string
          maps_url?: string | null
          name: string
          note?: string | null
          phone?: string | null
          updated_at?: string
          whatsapp?: string | null
        }
        Update: {
          area?: string | null
          category?: string | null
          created_at?: string
          id?: string
          maps_url?: string | null
          name?: string
          note?: string | null
          phone?: string | null
          updated_at?: string
          whatsapp?: string | null
        }
        Relationships: []
      }
      fund_adjustments: {
        Row: {
          amount: number
          created_at: string
          created_by: string
          direction: string
          happened_on: string
          id: string
          note: string
        }
        Insert: {
          amount: number
          created_at?: string
          created_by?: string
          direction: string
          happened_on?: string
          id?: string
          note: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string
          direction?: string
          happened_on?: string
          id?: string
          note?: string
        }
        Relationships: [
          {
            foreignKeyName: "fund_adjustments_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fund_months: {
        Row: {
          closed_at: string | null
          created_at: string
          month: string
          status: string
          target: number
        }
        Insert: {
          closed_at?: string | null
          created_at?: string
          month: string
          status?: string
          target: number
        }
        Update: {
          closed_at?: string | null
          created_at?: string
          month?: string
          status?: string
          target?: number
        }
        Relationships: []
      }
      instant_vote_ballots: {
        Row: {
          created_at: string
          id: string
          instant_vote_id: string
          member_id: string
          place_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          instant_vote_id: string
          member_id?: string
          place_id: string
        }
        Update: {
          created_at?: string
          id?: string
          instant_vote_id?: string
          member_id?: string
          place_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "instant_vote_ballots_instant_vote_id_fkey"
            columns: ["instant_vote_id"]
            isOneToOne: false
            referencedRelation: "instant_votes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vote_ballots_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vote_ballots_place_id_fkey"
            columns: ["place_id"]
            isOneToOne: false
            referencedRelation: "food_places"
            referencedColumns: ["id"]
          },
        ]
      }
      instant_votes: {
        Row: {
          closes_at: string | null
          created_at: string
          created_by: string
          id: string
          mode: string
          result_place_id: string | null
          title: string
          updated_at: string
        }
        Insert: {
          closes_at?: string | null
          created_at?: string
          created_by?: string
          id?: string
          mode: string
          result_place_id?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          closes_at?: string | null
          created_at?: string
          created_by?: string
          id?: string
          mode?: string
          result_place_id?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "instant_votes_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_votes_result_place_id_fkey"
            columns: ["result_place_id"]
            isOneToOne: false
            referencedRelation: "food_places"
            referencedColumns: ["id"]
          },
        ]
      }
      invitations: {
        Row: {
          created_at: string
          email: string
          id: string
          invited_by: string | null
          status: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          invited_by?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          invited_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "invitations_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          dedupe_key: string | null
          id: string
          member_id: string
          read: boolean
          ref_id: string | null
          title: string
          type: string
          url: string | null
        }
        Insert: {
          body?: string | null
          created_at?: string
          dedupe_key?: string | null
          id?: string
          member_id: string
          read?: boolean
          ref_id?: string | null
          title: string
          type: string
          url?: string | null
        }
        Update: {
          body?: string | null
          created_at?: string
          dedupe_key?: string | null
          id?: string
          member_id?: string
          read?: boolean
          ref_id?: string | null
          title?: string
          type?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notifications_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          claimed_at: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          id: string
          is_major: boolean
          member_id: string
          month: string
          status: string
          updated_at: string
        }
        Insert: {
          amount: number
          claimed_at?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          id?: string
          is_major?: boolean
          member_id: string
          month: string
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          claimed_at?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          id?: string
          is_major?: boolean
          member_id?: string
          month?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_month_fkey"
            columns: ["month"]
            isOneToOne: false
            referencedRelation: "fund_months"
            referencedColumns: ["month"]
          },
        ]
      }
      planned_spending: {
        Row: {
          category: string
          created_at: string
          due_date: string | null
          est_cost: number
          id: string
          purchased_spending_id: string | null
          source_recurring_id: string | null
          source_request_id: string | null
          status: string
          title: string
          updated_at: string
        }
        Insert: {
          category?: string
          created_at?: string
          due_date?: string | null
          est_cost: number
          id?: string
          purchased_spending_id?: string | null
          source_recurring_id?: string | null
          source_request_id?: string | null
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          due_date?: string | null
          est_cost?: number
          id?: string
          purchased_spending_id?: string | null
          source_recurring_id?: string | null
          source_request_id?: string | null
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "planned_spending_purchased_spending_id_fkey"
            columns: ["purchased_spending_id"]
            isOneToOne: false
            referencedRelation: "spending"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "planned_spending_source_recurring_id_fkey"
            columns: ["source_recurring_id"]
            isOneToOne: false
            referencedRelation: "recurring_spending"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "planned_spending_source_request_id_fkey"
            columns: ["source_request_id"]
            isOneToOne: false
            referencedRelation: "requests"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_path: string | null
          avatar_url: string | null
          created_at: string
          display_name: string
          has_entered: boolean
          id: string
          is_admin: boolean
          is_employed: boolean
          is_guest: boolean
          phone: string | null
          updated_at: string
        }
        Insert: {
          avatar_path?: string | null
          avatar_url?: string | null
          created_at?: string
          display_name?: string
          has_entered?: boolean
          id: string
          is_admin?: boolean
          is_employed?: boolean
          is_guest?: boolean
          phone?: string | null
          updated_at?: string
        }
        Update: {
          avatar_path?: string | null
          avatar_url?: string | null
          created_at?: string
          display_name?: string
          has_entered?: boolean
          id?: string
          is_admin?: boolean
          is_employed?: boolean
          is_guest?: boolean
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          member_id: string
          p256dh: string
          ua: string | null
          updated_at: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          member_id?: string
          p256dh: string
          ua?: string | null
          updated_at?: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          member_id?: string
          p256dh?: string
          ua?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      recurring_spending: {
        Row: {
          active: boolean
          amount: number
          category: string
          created_at: string
          created_by: string
          ends_on: string | null
          frequency: string
          id: string
          lead_days: number
          month_of_year: number | null
          monthday: number
          starts_on: string
          title: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          amount: number
          category?: string
          created_at?: string
          created_by?: string
          ends_on?: string | null
          frequency: string
          id?: string
          lead_days?: number
          month_of_year?: number | null
          monthday: number
          starts_on?: string
          title: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          amount?: number
          category?: string
          created_at?: string
          created_by?: string
          ends_on?: string | null
          frequency?: string
          id?: string
          lead_days?: number
          month_of_year?: number | null
          monthday?: number
          starts_on?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "recurring_spending_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      request_approvals: {
        Row: {
          created_at: string
          id: string
          member_id: string
          request_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          member_id?: string
          request_id: string
        }
        Update: {
          created_at?: string
          id?: string
          member_id?: string
          request_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "request_approvals_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "request_approvals_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "requests"
            referencedColumns: ["id"]
          },
        ]
      }
      requests: {
        Row: {
          created_at: string
          est_cost: number
          id: string
          planned_spending_id: string | null
          proposer_id: string
          reason: string | null
          status: string
          threshold: number
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          est_cost: number
          id?: string
          planned_spending_id?: string | null
          proposer_id?: string
          reason?: string | null
          status?: string
          threshold?: number
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          est_cost?: number
          id?: string
          planned_spending_id?: string | null
          proposer_id?: string
          reason?: string | null
          status?: string
          threshold?: number
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "requests_planned_spending_id_fkey"
            columns: ["planned_spending_id"]
            isOneToOne: false
            referencedRelation: "planned_spending"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "requests_proposer_id_fkey"
            columns: ["proposer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      spending: {
        Row: {
          amount: number
          category: string
          created_at: string
          created_by: string
          id: string
          note: string | null
          paid_from: string
          payer_id: string | null
          reimbursement: string | null
          settled_at: string | null
          settled_by: string | null
          spent_on: string
          title: string
          updated_at: string
        }
        Insert: {
          amount: number
          category?: string
          created_at?: string
          created_by?: string
          id?: string
          note?: string | null
          paid_from?: string
          payer_id?: string | null
          reimbursement?: string | null
          settled_at?: string | null
          settled_by?: string | null
          spent_on?: string
          title: string
          updated_at?: string
        }
        Update: {
          amount?: number
          category?: string
          created_at?: string
          created_by?: string
          id?: string
          note?: string | null
          paid_from?: string
          payer_id?: string | null
          reimbursement?: string | null
          settled_at?: string | null
          settled_by?: string | null
          spent_on?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "spending_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "spending_payer_id_fkey"
            columns: ["payer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "spending_settled_by_fkey"
            columns: ["settled_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      vote_ballots: {
        Row: {
          choice: boolean | null
          created_at: string
          id: string
          member_id: string
          option_id: string | null
          vote_id: string
        }
        Insert: {
          choice?: boolean | null
          created_at?: string
          id?: string
          member_id?: string
          option_id?: string | null
          vote_id: string
        }
        Update: {
          choice?: boolean | null
          created_at?: string
          id?: string
          member_id?: string
          option_id?: string | null
          vote_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vote_ballots_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vote_ballots_option_id_fkey"
            columns: ["option_id"]
            isOneToOne: false
            referencedRelation: "vote_options"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vote_ballots_vote_id_fkey"
            columns: ["vote_id"]
            isOneToOne: false
            referencedRelation: "votes"
            referencedColumns: ["id"]
          },
        ]
      }
      vote_options: {
        Row: {
          created_at: string
          icon: string | null
          id: string
          label: string
          vote_id: string
        }
        Insert: {
          created_at?: string
          icon?: string | null
          id?: string
          label: string
          vote_id: string
        }
        Update: {
          created_at?: string
          icon?: string | null
          id?: string
          label?: string
          vote_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vote_options_vote_id_fkey"
            columns: ["vote_id"]
            isOneToOne: false
            referencedRelation: "votes"
            referencedColumns: ["id"]
          },
        ]
      }
      votes: {
        Row: {
          created_at: string
          created_by: string
          deadline: string | null
          id: string
          status: string
          title: string
          type: string
          updated_at: string
          winner_option_id: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string
          deadline?: string | null
          id?: string
          status?: string
          title: string
          type: string
          updated_at?: string
          winner_option_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          deadline?: string | null
          id?: string
          status?: string
          title?: string
          type?: string
          updated_at?: string
          winner_option_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "votes_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "votes_winner_option_id_fkey"
            columns: ["winner_option_id"]
            isOneToOne: false
            referencedRelation: "vote_options"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      fund_movements: {
        Row: {
          amount: number | null
          kind: string | null
          label: string | null
          member_id: string | null
          occurred_at: string | null
          ref_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      add_past_payment: {
        Args: {
          p_amount: number
          p_member_id: string
          p_month: string
          p_paid?: boolean
        }
        Returns: Json
      }
      admin_notify: {
        Args: { p_body?: string; p_member_ids?: string[]; p_title: string }
        Returns: number
      }
      ar_bhd: { Args: { amount: number }; Returns: string }
      ar_day_month: { Args: { d: string }; Returns: string }
      ar_digits: { Args: { input: string }; Returns: string }
      ar_month_year: { Args: { d: string }; Returns: string }
      ar_when: { Args: { ts: string }; Returns: string }
      close_month: { Args: { p_month: string }; Returns: Json }
      fund_balance: { Args: never; Returns: Json }
      generate_chore_occurrences: { Args: never; Returns: number }
      generate_planned_spending: { Args: never; Returns: number }
      get_app_config: { Args: { p_key: string }; Returns: string }
      is_admin: { Args: never; Returns: boolean }
      notify_all: {
        Args: {
          p_body?: string
          p_title: string
          p_type: string
          p_url?: string
        }
        Returns: number
      }
      notify_all_except: {
        Args: {
          actor: string
          p_body?: string
          p_ref_id?: string
          p_title: string
          p_type: string
          p_url?: string
        }
        Returns: number
      }
      notify_member: {
        Args: {
          p_body?: string
          p_title: string
          p_type: string
          p_url?: string
          target: string
        }
        Returns: {
          body: string | null
          created_at: string
          dedupe_key: string | null
          id: string
          member_id: string
          read: boolean
          ref_id: string | null
          title: string
          type: string
          url: string | null
        }
        SetofOptions: {
          from: "*"
          to: "notifications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      notify_members: {
        Args: {
          p_body?: string
          p_dedupe_key?: string
          p_ref_id?: string
          p_title: string
          p_type: string
          p_url?: string
          targets: string[]
        }
        Returns: number
      }
      ping_keepalive: { Args: never; Returns: undefined }
      send_daily_reminders: { Args: never; Returns: number }
      send_vote_closing_reminders: { Args: never; Returns: number }
      set_member_employed: {
        Args: { employed: boolean; target: string }
        Returns: {
          avatar_path: string | null
          avatar_url: string | null
          created_at: string
          display_name: string
          has_entered: boolean
          id: string
          is_admin: boolean
          is_employed: boolean
          is_guest: boolean
          phone: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_member_guest: {
        Args: { p_guest: boolean; p_member: string }
        Returns: Json
      }
      set_month_composition: {
        Args: { p_entries: Json; p_month: string }
        Returns: Json
      }
      settle_out_of_pocket: {
        Args: { p_outcome: string; p_spending_id: string }
        Returns: Json
      }
      upsert_push_subscription: {
        Args: {
          p_auth: string
          p_endpoint: string
          p_p256dh: string
          p_ua?: string
        }
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const

