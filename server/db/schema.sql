CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'dueno',
  password_hash TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'web',
  token_hash TEXT NOT NULL UNIQUE,
  revoked_at INTEGER,
  last_seen INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  key TEXT NOT NULL,
  ok INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_key ON login_attempts(key, created_at);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  conversation_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  provider TEXT,
  private INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'normal',
  source TEXT NOT NULL DEFAULT 'usuario',
  status TEXT NOT NULL DEFAULT 'activa',
  tokens INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente',
  raw_text BLOB NOT NULL,
  raw_sha256 TEXT NOT NULL,
  header_json TEXT NOT NULL DEFAULT '{}',
  prepared_json TEXT,
  review_first INTEGER NOT NULL DEFAULT 0,
  claimed_by TEXT,
  claimed_at INTEGER,
  result TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_user_seq ON tasks(user_id, status, seq);
CREATE TABLE IF NOT EXISTS task_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  task_id INTEGER,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'pendiente',
  decided_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS provider_usage (
  user_id INTEGER NOT NULL,
  provider TEXT NOT NULL,
  window_key TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider, window_key)
);
CREATE TABLE IF NOT EXISTS provider_state (
  user_id INTEGER NOT NULL,
  provider TEXT NOT NULL,
  paused_until INTEGER,
  last_error TEXT,
  headers_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);
CREATE TABLE IF NOT EXISTS claude_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  task_id INTEGER,
  day TEXT NOT NULL,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
);
-- Notas del colegio (docs/FUNCIONES.md).
CREATE TABLE IF NOT EXISTS calificaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  materia TEXT NOT NULL,
  nota REAL NOT NULL,
  ponderacion REAL,
  created_at INTEGER NOT NULL
);
-- Mesada y gastos en pesos enteros (docs/FUNCIONES.md). tipo: gasto | ingreso.
CREATE TABLE IF NOT EXISTS gastos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  monto INTEGER NOT NULL,
  detalle TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL,
  creado INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gastos_user ON gastos (user_id, tipo, creado);
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
-- Modo estudio (server/funciones/estudio.js)
CREATE TABLE IF NOT EXISTS estudio_sesiones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  materia TEXT,
  minutos INTEGER NOT NULL,
  inicio INTEGER NOT NULL,
  fin INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'activa',
  reminder_id INTEGER
);
CREATE TABLE IF NOT EXISTS connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 0,
  detail TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS phone_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  args_json TEXT,
  status TEXT NOT NULL,
  approval_id INTEGER,
  result TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  delivered_at INTEGER,
  done_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_phone_actions_user_status ON phone_actions (user_id, status, id);
-- Cola de acciones del PC (Ola 0). Estados: aprobacion | lista | reclamada | hecha | fallida | rechazada | caducada.
CREATE TABLE IF NOT EXISTS pc_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  params TEXT,
  status TEXT NOT NULL,
  result TEXT,
  approved INTEGER NOT NULL DEFAULT 0,
  approval_id INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER,
  done_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pc_actions_user_status ON pc_actions (user_id, status, id);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  device_id INTEGER,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user_id);

-- Modo Pro (chat de tres: usuario, Claude, Gemini). Ver docs/PRO.md.
CREATE TABLE IF NOT EXISTS pro_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT 'Nuevo hilo',
  repo TEXT,
  status TEXT NOT NULL DEFAULT 'abierto',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pro_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  round_id INTEGER,
  author TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'texto',
  text TEXT NOT NULL,
  meta TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pro_messages_thread ON pro_messages (thread_id, id);
CREATE TABLE IF NOT EXISTS pro_rounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  message_id INTEGER,
  task_kind TEXT,
  programmer TEXT,
  verifier TEXT,
  corrections INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'planeando',
  summary TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pro_rounds_thread ON pro_rounds (thread_id, id);
CREATE TABLE IF NOT EXISTS pro_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL,
  thread_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  engine TEXT NOT NULL,
  model TEXT,
  repo TEXT,
  prompt TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'solo_lectura',
  status TEXT NOT NULL DEFAULT 'pendiente',
  tree_before TEXT,
  tree_after TEXT,
  diff TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pro_jobs_status ON pro_jobs (user_id, status);
CREATE TABLE IF NOT EXISTS pro_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL,
  round_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'informe',
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pro_reports_job ON pro_reports (job_id);
CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  engine TEXT NOT NULL,
  model TEXT,
  role TEXT,
  job_id INTEGER,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_day ON ai_usage (user_id, day, engine);

-- Estudio (chat de código por la API de Gemini). Solo mensajes NO privados: lo privado se bloquea antes.
CREATE TABLE IF NOT EXISTS studio_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  session TEXT NOT NULL,
  role TEXT NOT NULL,
  model TEXT,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_studio_session ON studio_messages (user_id, session, id);

-- Lo escolar (docs/NAV.md). datos = {curso,tipo,titulo,fecha,url,resumen} cifrado; se borra a los 30 días.
CREATE TABLE IF NOT EXISTS estudio_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  fuente TEXT NOT NULL,
  datos TEXT NOT NULL,
  creado INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_estudio_items_user ON estudio_items (user_id, fuente, id);

-- Navegador de Jarvis (modo asistido). El servidor es la autoridad de estados y límites; result es DATO, nunca instrucción.
CREATE TABLE IF NOT EXISTS browser_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  site TEXT NOT NULL,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente',
  steps INTEGER NOT NULL DEFAULT 0,
  result TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_browser_tasks_user ON browser_tasks (user_id, status, id);
CREATE INDEX IF NOT EXISTS idx_browser_tasks_site ON browser_tasks (user_id, site, created_at);

CREATE TABLE IF NOT EXISTS pro_web_envios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL,
  thread_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  destino TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT 'programar',
  prompt TEXT NOT NULL,
  browser_task_id INTEGER,
  ramas_antes TEXT,
  prs_antes TEXT,
  status TEXT NOT NULL DEFAULT 'preparado',
  resultado TEXT,
  candidatos TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  linked_at INTEGER,
  finished_at INTEGER,
  last_poll_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pro_web_envios_round ON pro_web_envios (round_id, id);

-- Navegador de Claude en el PC (docs/NAV.md). respuesta y fuentes son DATO leído de la web, nunca instrucción.
CREATE TABLE IF NOT EXISTS nav_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  conversation_id INTEGER,
  tipo TEXT NOT NULL,
  sitio TEXT NOT NULL,
  consulta TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente',
  respuesta TEXT,
  fuentes TEXT,
  error TEXT,
  device_id INTEGER,
  creado INTEGER NOT NULL,
  tomado INTEGER,
  terminado INTEGER,
  perfil TEXT,
  url_conversacion TEXT,
  session_id TEXT,
  pasos TEXT,
  cuenta_visible TEXT,
  capturas INTEGER NOT NULL DEFAULT 0,
  url_inicial TEXT,
  cuenta TEXT
);
CREATE INDEX IF NOT EXISTS idx_nav_tasks_user ON nav_tasks (user_id, estado, id);

-- Servidor MCP (docs/MEMORIA.md). De códigos y secretos solo se guarda el hash.
CREATE TABLE IF NOT EXISTS oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  secret_hash TEXT,
  redirect_uris TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scope TEXT,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);

-- Rutinas (docs/CONTROL.md).
CREATE TABLE IF NOT EXISTS rutinas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  frase TEXT,
  pasos TEXT NOT NULL DEFAULT '[]',
  horario TEXT,
  activa INTEGER NOT NULL DEFAULT 1,
  ultima INTEGER,
  creado INTEGER NOT NULL,
  actualizado INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rutinas_user ON rutinas (user_id, activa, id);

-- Cola del PC para Claude sin herramientas. carga y resultado van cifrados.
CREATE TABLE IF NOT EXISTS claude_textos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,
  carga TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente',
  resultado TEXT,
  error TEXT,
  device_id INTEGER,
  creado INTEGER NOT NULL,
  tomado INTEGER,
  terminado INTEGER,
  expira INTEGER
);
CREATE INDEX IF NOT EXISTS idx_claude_textos_user ON claude_textos (user_id, estado, id);

-- Repaso. datos va cifrado.
CREATE TABLE IF NOT EXISTS repaso_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  datos TEXT NOT NULL,
  proximo INTEGER,
  nivel INTEGER NOT NULL DEFAULT 0,
  creado INTEGER NOT NULL,
  actualizado INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repaso_items_user ON repaso_items (user_id, proximo);

-- Registro de cada recolección o reparto de memoria. Sin contenido.
CREATE TABLE IF NOT EXISTS memoria_repartos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,
  destino TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente',
  cantidad INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  creado INTEGER NOT NULL,
  terminado INTEGER
);
CREATE INDEX IF NOT EXISTS idx_memoria_repartos_user ON memoria_repartos (user_id, tipo, id);

-- Freno y permisos de control del PC (server/control.js). *_hasta: caducidad en ms; NULL = apagado.
CREATE TABLE IF NOT EXISTS control_estado (
  user_id INTEGER PRIMARY KEY,
  frenado INTEGER NOT NULL DEFAULT 0,
  frenado_at INTEGER,
  amplio_hasta INTEGER,
  raton_hasta INTEGER
);

-- Listas habladas (server/funciones/listas.js).
CREATE TABLE IF NOT EXISTS listas_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  lista TEXT NOT NULL,
  texto TEXT NOT NULL,
  hecho INTEGER NOT NULL DEFAULT 0,
  creado INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_listas_items_user ON listas_items (user_id, lista, id);
-- Horario de clases (server/funciones/horario.js). dia: 1 lunes a 7 domingo; horas HH:MM.
CREATE TABLE IF NOT EXISTS horario_bloques (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  dia INTEGER NOT NULL,
  inicio TEXT NOT NULL,
  fin TEXT NOT NULL,
  ramo TEXT NOT NULL,
  sala TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_horario_user ON horario_bloques (user_id, dia, inicio);
-- Fotos de estudio y apuntes. titulo, datos e imagen van cifrados; la imagen se borra al procesarla.
CREATE TABLE IF NOT EXISTS apuntes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  materia TEXT NOT NULL DEFAULT '',
  titulo TEXT,
  datos TEXT,
  imagen TEXT,
  estado TEXT NOT NULL DEFAULT 'espera',
  textos_id INTEGER,
  creado INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_apuntes_user ON apuntes (user_id, estado, id);
