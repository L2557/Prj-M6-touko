-- =====================================================================
-- TOUKO · Supabase · Row Level Security (executar no SQL Editor)
--
-- Modelo "zero-trust": os utilizadores do TOUKO NÃO são utilizadores do Supabase Auth
-- (o login é gerido pelo server.js). Por isso NENHUMA tabela deve ser acessível pela API REST pública
-- (anon / authenticated). Com RLS ligado e SEM políticas, essas roles ficam bloqueadas em 100% das linhas,
-- mesmo que alguém obtenha a anon key e chame https://<projeto>.supabase.co/rest/v1/...
-- O server.js liga-se com a connection string da role `postgres`, que ignora o RLS (BYPASSRLS).
--
-- (O server.js também aplica isto sozinho ao arrancar; este script serve para o veres/auditares.)
-- =====================================================================

ALTER TABLE IF EXISTS public.users       ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.servers     ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.members     ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.channels    ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.dm_members  ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.messages    ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.reactions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.bans        ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.files       ENABLE ROW LEVEL SECURITY;   -- avatares e anexos (guardados na BD; só o servidor os serve, com verificação de permissões)
ALTER TABLE IF EXISTS public.email_tokens ENABLE ROW LEVEL SECURITY;

-- Cinto e suspensórios: retira também os privilégios às roles da API (e a futuras tabelas).
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

-- Integridade contra corridas (cliques/pedidos simultâneos):
--   reactions  -> PRIMARY KEY (message_id, user_id, emoji)   (já existe)
--   members    -> PRIMARY KEY (server_id, user_id)          (já existe)
--   dm_members -> PRIMARY KEY (channel_id, user_id)          (já existe)
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_username_lower ON public.users (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS ux_channels_server_name ON public.channels (server_id, name);

-- Só se já tinhas corrido uma versão anterior do servidor (o server.js também faz isto sozinho ao arrancar):
ALTER TABLE IF EXISTS public.channels ADD COLUMN IF NOT EXISTS dm_key TEXT UNIQUE;
ALTER TABLE IF EXISTS public.users    ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS public.users    ADD COLUMN IF NOT EXISTS avatar_id INTEGER;
ALTER TABLE IF EXISTS public.users    ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS public.users    ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS public.messages ADD COLUMN IF NOT EXISTS attachment_id INTEGER;

-- Verificação: todas as tabelas devem aparecer com rowsecurity = true
-- SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public';
