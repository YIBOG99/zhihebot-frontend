/** 独立 Supabase 客户端；仅使用本项目自己的公开 URL 与 publishable/anon key。 */

import { createClient } from '@supabase/supabase-js';
import type { Database, Json } from './types';

export type StoreMetrics = {
  active_products: number;
  display_sales_base: number;
  completed_orders: number;
  product_sales: Record<string, number>;
  product_group_titles?: Record<string, string[]>;
};

export type CustomerSummary = {
  id: string; username: string | null; email: string | null; phone: string | null;
  created_at: string; last_sign_in_at: string | null; verified_at: string | null;
  balance: number; block_id: string | null; is_admin: boolean;
};
export type CustomerDetail = {
  spent: number; recharged: number;
  orders: { id: string; title: string | null; amount: number; status: string;
    payment_status: string; payment_method: string | null; created_at: string; quantity: number }[];
};
type AccessBlock = { id: string; user_id: string | null; ip: string | null; reason: string; created_at: string };

type StoreDatabase = Database & {
  public: {
    Tables: {
      store_order_devices: {
        Row: { order_id: string; device_hash: string; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      store_device_blocks: {
        Row: { device_hash: string; reason: string; created_at: string };
        Insert: { device_hash: string; reason: string };
        Update: never;
        Relationships: [];
      };
      store_access_blocks: {
        Row: AccessBlock;
        Insert: { ip?: string; user_id?: string; reason?: string };
        Update: never;
        Relationships: [];
      };
      zpay_transactions: {
        Row: { provider_order_no: string; provider_trade_no: string | null; order_id: string;
          channel: string; amount: number; state: string; paid_at: string | null;
          settled_at: string | null; last_checked_at: string | null; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Functions: {
      read_store_theme: { Args: Record<never, never>; Returns: { mode: "day" | "night" | "auto"; start: string; end: string; now: number } };
      save_store_theme: { Args: { _mode: string; _start: string; _end: string; _password: string }; Returns: string };
      admin_site_block: { Args: { _order: string; _action: string }; Returns: number };
      admin_site_block_list: { Args: Record<string, never>; Returns: {order_id:string; identifiers:number}[] };
      admin_archive_product: { Args: { _id: string }; Returns: number };
      admin_optimize_sku: { Args: { _category: string | null }; Returns: number };
      admin_customers: { Args: { _search: string; _offset: number }; Returns: CustomerSummary[] };
      admin_customer_detail: { Args: { _id: string; _offset: number }; Returns: CustomerDetail };
      admin_delivery_email_rows: { Args: { _search: string }; Returns: {
        order_id: string; title: string | null; recipient: string | null; state: string; sent_at: string | null;
        provider_id: string | null; last_error: string | null; attempts: number; can_resend: boolean;
      }[] };
      admin_requeue_delivery_email: { Args: { _order_id: string }; Returns: boolean };
      admin_order_funnel: { Args: { _start: string; _end: string }; Returns: {
        created: number; paid: number; fulfilled: number; closed_unpaid: number;
        average_ticket: number | null; median_payment_seconds: number | null;
      } };
      create_wallet_recharge: { Args: { _amount: number }; Returns: string };
      admin_save_product_catalog: { Args: { _id: string; _payload: Json; _create: boolean; _mode: string; _body: string; _email: boolean; _children: string[] | null }; Returns: undefined };
      admin_store_report: { Args: { _start: string; _end: string }; Returns: {
        days: { day: string; amount: number; visits: number }[];
        channels: { channel: string; amount: number; orders: number }[];
      } };
      store_public_metrics: { Args: Record<string, never>; Returns: StoreMetrics };
      admin_product_order_units: { Args: { _product_id: string }; Returns: number };
      admin_add_order_message: { Args: { _order_id: string; _body: string }; Returns: undefined };
      admin_manual_paid_text_delivery: { Args: { _order_id: string; _body: string; _reference: string; _amount: number }; Returns: undefined };
      admin_deliver_order_text: { Args: { _order_id: string; _body: string }; Returns: undefined };
      admin_product_delivery: { Args: { _product_id: string }; Returns: string | null };
      admin_save_product_delivery: { Args: { _id: string; _payload: Json; _create: boolean; _mode: string; _body: string; _email: boolean }; Returns: undefined };
      admin_find_orders_by_card: { Args: { _code: string }; Returns: Json };
      fresh_order_lookup: {
        Args: { _order_id: string; _contact: string; _password_hash: string };
        Returns: Json;
      };
    };
  };
};

declare global {
  interface ImportMetaEnv {
    readonly VITE_ONEDAY_APP_ID?: string;
    readonly VITE_PUBLIC_SNAPSHOT_MODE?: 'true' | 'false';
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}

// Storefront and payment Worker use the same new Supabase project.
export const supabaseUrl = 'https://unnhilwpomxssywtsarw.supabase.co';
export const supabaseAnonKey = 'sb_publishable_1HtH7Bb4v-xrgZRsh_E40g_9ZenGg3q';
export const supabaseConfigured = true;
export const projectUrlId = import.meta.env.VITE_ONEDAY_APP_ID || 'zhihe-preview';

export function getSupabaseUrl(): string {
  return supabaseUrl;
}

export const supabase = createClient<StoreDatabase>(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
  global: {
    headers: { 'OneDay-App-Id': projectUrlId },
  },
});
