import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.95.3/+esm';

export const supabase = createClient(
  'https://snshgxxtznzpoetgryiy.supabase.co',
  'sb_publishable_uudJ60HLYIw78iPH8oqzyA_ALrS8Vn4',
  { auth: { detectSessionInUrl: false } },
);
