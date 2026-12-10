
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "activities": {
                  Row: {
                    "average_cadence": number | null,"average_heartrate": number | null,"average_speed": number | null,"average_watts": number | null,"created_at": string,"description": string | null,"distance_m": number | null,"elapsed_time_s": number | null,"end_latlng": Json | null,"external_id": string,"feel": number | null,"ftp": number | null,"id": string,"indoor": boolean | null,"intensity": number | null,"joules": number | null,"max_heartrate": number | null,"max_speed": number | null,"moving_time_s": number | null,"name": string,"provider": string,"raw_data": NonNullable<Json>,"rpe": number | null,"start_date_local": string,"start_latlng": Json | null,"summary_polyline": string | null,"total_elevation_gain_m": number | null,"trainer": boolean | null,"training_load": number | null,"type": string,"updated_at": string,"user_id": string,"weighted_average_watts": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "average_cadence"?: number | null,"average_heartrate"?: number | null,"average_speed"?: number | null,"average_watts"?: number | null,"created_at"?: string,"description"?: string | null,"distance_m"?: number | null,"elapsed_time_s"?: number | null,"end_latlng"?: Json | null,"external_id": string,"feel"?: number | null,"ftp"?: number | null,"id"?: string,"indoor"?: boolean | null,"intensity"?: number | null,"joules"?: number | null,"max_heartrate"?: number | null,"max_speed"?: number | null,"moving_time_s"?: number | null,"name": string,"provider": string,"raw_data"?: NonNullable<Json>,"rpe"?: number | null,"start_date_local": string,"start_latlng"?: Json | null,"summary_polyline"?: string | null,"total_elevation_gain_m"?: number | null,"trainer"?: boolean | null,"training_load"?: number | null,"type"?: string,"updated_at"?: string,"user_id": string,"weighted_average_watts"?: number | null
                  }
                  Update: {
                    "average_cadence"?: number | null,"average_heartrate"?: number | null,"average_speed"?: number | null,"average_watts"?: number | null,"created_at"?: string,"description"?: string | null,"distance_m"?: number | null,"elapsed_time_s"?: number | null,"end_latlng"?: Json | null,"external_id"?: string,"feel"?: number | null,"ftp"?: number | null,"id"?: string,"indoor"?: boolean | null,"intensity"?: number | null,"joules"?: number | null,"max_heartrate"?: number | null,"max_speed"?: number | null,"moving_time_s"?: number | null,"name"?: string,"provider"?: string,"raw_data"?: NonNullable<Json>,"rpe"?: number | null,"start_date_local"?: string,"start_latlng"?: Json | null,"summary_polyline"?: string | null,"total_elevation_gain_m"?: number | null,"trainer"?: boolean | null,"training_load"?: number | null,"type"?: string,"updated_at"?: string,"user_id"?: string,"weighted_average_watts"?: number | null
                  }
                  Relationships: [
                    
                  ]
                },"calendar_events": {
                  Row: {
                    "category": string | null,"completed": boolean,"created_at": string,"description": string | null,"external_id": string,"id": string,"load": number | null,"moving_time_s": number | null,"name": string,"provider": string,"raw_data": NonNullable<Json>,"start_date_local": string,"type": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category"?: string | null,"completed"?: boolean,"created_at"?: string,"description"?: string | null,"external_id": string,"id"?: string,"load"?: number | null,"moving_time_s"?: number | null,"name": string,"provider"?: string,"raw_data"?: NonNullable<Json>,"start_date_local": string,"type"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "category"?: string | null,"completed"?: boolean,"created_at"?: string,"description"?: string | null,"external_id"?: string,"id"?: string,"load"?: number | null,"moving_time_s"?: number | null,"name"?: string,"provider"?: string,"raw_data"?: NonNullable<Json>,"start_date_local"?: string,"type"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"power_curves": {
                  Row: {
                    "id": string,"provider": string,"recent": Json | null,"season": Json | null,"updated_at": string,"user_id": string,"weight_kg": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"provider"?: string,"recent"?: Json | null,"season"?: Json | null,"updated_at"?: string,"user_id": string,"weight_kg"?: number | null
                  }
                  Update: {
                    "id"?: string,"provider"?: string,"recent"?: Json | null,"season"?: Json | null,"updated_at"?: string,"user_id"?: string,"weight_kg"?: number | null
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "avatar_url": string | null,"city": string | null,"country": string | null,"created_at": string,"email": string | null,"ftp": number | null,"full_name": string | null,"id": string,"max_hr": number | null,"resting_hr": number | null,"rider_settings": NonNullable<Json>,"sport_settings": NonNullable<Json>,"updated_at": string,"use_imperial": boolean,"vo2max": number | null,"weight_kg": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_url"?: string | null,"city"?: string | null,"country"?: string | null,"created_at"?: string,"email"?: string | null,"ftp"?: number | null,"full_name"?: string | null,"id": string,"max_hr"?: number | null,"resting_hr"?: number | null,"rider_settings"?: NonNullable<Json>,"sport_settings"?: NonNullable<Json>,"updated_at"?: string,"use_imperial"?: boolean,"vo2max"?: number | null,"weight_kg"?: number | null
                  }
                  Update: {
                    "avatar_url"?: string | null,"city"?: string | null,"country"?: string | null,"created_at"?: string,"email"?: string | null,"ftp"?: number | null,"full_name"?: string | null,"id"?: string,"max_hr"?: number | null,"resting_hr"?: number | null,"rider_settings"?: NonNullable<Json>,"sport_settings"?: NonNullable<Json>,"updated_at"?: string,"use_imperial"?: boolean,"vo2max"?: number | null,"weight_kg"?: number | null
                  }
                  Relationships: [
                    
                  ]
                },"provider_connections": {
                  Row: {
                    "access_token": string | null,"api_key": string | null,"athlete_profile": Json | null,"created_at": string,"external_athlete_id": string | null,"history_complete": boolean,"id": string,"last_error": string | null,"last_synced_at": string | null,"profile_synced_at": string | null,"provider": string,"refresh_token": string | null,"scope": string | null,"status": string,"token_expires_at": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_token"?: string | null,"api_key"?: string | null,"athlete_profile"?: Json | null,"created_at"?: string,"external_athlete_id"?: string | null,"history_complete"?: boolean,"id"?: string,"last_error"?: string | null,"last_synced_at"?: string | null,"profile_synced_at"?: string | null,"provider": string,"refresh_token"?: string | null,"scope"?: string | null,"status"?: string,"token_expires_at"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "access_token"?: string | null,"api_key"?: string | null,"athlete_profile"?: Json | null,"created_at"?: string,"external_athlete_id"?: string | null,"history_complete"?: boolean,"id"?: string,"last_error"?: string | null,"last_synced_at"?: string | null,"profile_synced_at"?: string | null,"provider"?: string,"refresh_token"?: string | null,"scope"?: string | null,"status"?: string,"token_expires_at"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"saved_sections": {
                  Row: {
                    "created_at": string,"distance_m": number,"efforts": NonNullable<Json>,"id": string,"name": string,"points": NonNullable<Json>,"source_activity_id": string | null,"sport": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"distance_m": number,"efforts"?: NonNullable<Json>,"id"?: string,"name": string,"points": NonNullable<Json>,"source_activity_id"?: string | null,"sport"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"distance_m"?: number,"efforts"?: NonNullable<Json>,"id"?: string,"name"?: string,"points"?: NonNullable<Json>,"source_activity_id"?: string | null,"sport"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"wellness": {
                  Row: {
                    "atl": number | null,"comments": string | null,"created_at": string,"ctl": number | null,"date": string,"fatigue": number | null,"hrv": number | null,"id": string,"mood": number | null,"provider": string,"ramp_rate": number | null,"raw_data": NonNullable<Json>,"readiness": number | null,"resting_hr": number | null,"sleep_quality": number | null,"sleep_score": number | null,"sleep_secs": number | null,"soreness": number | null,"stress": number | null,"tsb": number | null,"updated_at": string,"user_id": string,"vo2max": number | null,"weight_kg": number | null,"wellness_raw_lite": Json | null
                  }
                  ComputedFields: "wellness_raw_lite"
                  Insert: {
                    "atl"?: number | null,"comments"?: string | null,"created_at"?: string,"ctl"?: number | null,"date": string,"fatigue"?: number | null,"hrv"?: number | null,"id"?: string,"mood"?: number | null,"provider"?: string,"ramp_rate"?: number | null,"raw_data"?: NonNullable<Json>,"readiness"?: number | null,"resting_hr"?: number | null,"sleep_quality"?: number | null,"sleep_score"?: number | null,"sleep_secs"?: number | null,"soreness"?: number | null,"stress"?: number | null,"tsb"?: number | null,"updated_at"?: string,"user_id": string,"vo2max"?: number | null,"weight_kg"?: number | null
                  }
                  Update: {
                    "atl"?: number | null,"comments"?: string | null,"created_at"?: string,"ctl"?: number | null,"date"?: string,"fatigue"?: number | null,"hrv"?: number | null,"id"?: string,"mood"?: number | null,"provider"?: string,"ramp_rate"?: number | null,"raw_data"?: NonNullable<Json>,"readiness"?: number | null,"resting_hr"?: number | null,"sleep_quality"?: number | null,"sleep_score"?: number | null,"sleep_secs"?: number | null,"soreness"?: number | null,"stress"?: number | null,"tsb"?: number | null,"updated_at"?: string,"user_id"?: string,"vo2max"?: number | null,"weight_kg"?: number | null
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "wellness_raw_lite":
{ Args: { "w": Omit<Database["public"]['Tables']["wellness"]['Row'], Database["public"]['Tables']["wellness"]['ComputedFields']> }; Returns: Json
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

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            
          }
        }
} as const
