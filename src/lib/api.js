// Camada de dados. Com VITE_SUPABASE_* usa o Supabase; sem eles roda em MODO DEMO (localStorage).
import { createClient } from '@supabase/supabase-js';
import { onlyDigits, dayKeyOf } from './format';
import { DEFAULT_SLOT_HOURS, isOpenDay, slotsOfDay } from './slots';
import { CHAVES } from './storage';
import { empresa } from './empresa';
import { slug } from './slug';

const url = import.meta.env.VITE_SUPABASE_URL;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY;
// Só para testes: e-mail sugerido no campo de login do painel (VITE_ADMIN_EMAIL, opcional).
// O login NÃO depende mais dele: cada administradora entra com o próprio e-mail e senha (Supabase Auth)
// e o acesso à empresa é conferido em empresa_admins (is_empresa_admin, supabase/saas/001_empresas.sql).
export const ADMIN_EMAIL_TESTE = import.meta.env.VITE_ADMIN_EMAIL || '';
export const isDemo = !url || !anon;
// limite de fotos vinculadas a uma cliente (gatilho gallery_photos_limite_cliente, migration-20)
export const MAX_FOTOS_CLIENTE = 10;
export const LIMITE_FOTOS = 'LIMITE_10_FOTOS';
const sb = isDemo ? null : createClient(url, anon);
// Cliente do Supabase (null no modo demo). Usa o padrão do supabase-js: detectSessionInUrl ativo e flowType
// 'implicit', então o link de convite/recuperação (#access_token=...&type=invite|recovery) vira sessão sozinho.
// Usado pela tela DefinirSenha (updateUser / onAuthStateChange / signOut) e pela aba WhatsApp do painel
// (lê whatsapp_status e grava só comando/comando_em).
export const supabase = sb;

const normPhone = (p) => {
  const d = onlyDigits(p);
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
};
const unwrap = ({ data, error }) => {
  if (error) throw error.code === '23P01' ? new Error('SLOT_TAKEN') : error.code === '23503' ? new Error('CLIENT_GONE') : error.code === '23505' ? new Error('PHONE_EXISTS') : new Error(error.message);
  return data;
};

// resposta de client_login / client_register: { token, cliente: { id, name, phone, created_at }, is_new }
const sessionOf = (r) => {
  if (!r?.token || !r.cliente) throw new Error('TRY_AGAIN');
  const c = r.cliente;
  return { id: c.id, name: c.name, phone: c.phone, created_at: c.created_at, token: r.token, isNew: !!r.is_new };
};

// ---------- Empresa do admin logado ----------
// { id, slug, nome } da empresa do endereço (slug), depois de conferido que o usuário logado a administra.
// Preenchida por adminLogin / adminSession. Toda gravação do painel leva este empresa_id, e toda leitura,
// alteração e exclusão do painel filtra por ele (a mesma pessoa pode administrar mais de uma empresa).
let empresaDoAdmin = null;
const empresaId = () => {
  if (!empresaDoAdmin?.id) throw new Error('SEM_EMPRESA');
  return empresaDoAdmin.id;
};
/** id da empresa do admin logado (null fora do painel). Usado pela aba WhatsApp. */
export const adminEmpresaId = () => empresaDoAdmin?.id ?? null;

// Slug do endereço -> empresa, só se o usuário logado for admin dela:
// 1) select em empresas pelo slug: a policy empresas_admin_select (001) só devolve empresas que ele administra;
// 2) is_empresa_admin(p_empresa) (001) confirma o vínculo em empresa_admins.
// Não existe (ainda) função de descoberta "minhas empresas"; ver supabase/saas/LEIA-ME.md, seção Front.
const resolverEmpresaDoAdmin = async () => {
  empresaDoAdmin = null;
  if (!slug) throw new Error('SEM_SLUG');
  const e = unwrap(await sb.from('empresas').select('id, slug, nome').eq('slug', slug).maybeSingle());
  if (!e?.id) throw new Error('SEM_VINCULO');
  if (unwrap(await sb.rpc('is_empresa_admin', { p_empresa: e.id })) !== true) throw new Error('SEM_VINCULO');
  empresaDoAdmin = { id: e.id, slug: e.slug, nome: e.nome };
  return empresaDoAdmin;
};

/* ------------------------------ Supabase ------------------------------ */
// Leituras e ações públicas (cliente final): sempre com o slug do endereço (p_slug).
// Painel: empresa_id da empresa do admin logado (empresaId()).
// Assinaturas esperadas das funções do banco: supabase/saas/LEIA-ME.md, seção Front.
const remote = {
  // Dados públicos da empresa do slug: empresa_publica(p_slug). Campos em supabase/saas/LEIA-ME.md (Front).
  // null = slug sem empresa.
  empresaPublica: async () => unwrap(await sb.rpc('empresa_publica', { p_slug: slug })),

  // Entrada da cliente já cadastrada nesta empresa, só com o telefone: client_login(p_slug, p_telefone).
  // Erros vêm no JSON (resposta 200), campo error: INVALID_PHONE ou CLIENT_NOT_FOUND (telefone sem cadastro:
  // a tela pede o nome uma única vez e chama registerClient). Excesso de tentativas: exceção RATE_LIMITED.
  // O token devolvido carrega a empresa; client_book, client_appointments e client_cancel recebem o token e
  // o slug (o banco recusa token de outra empresa). client_logout usa só o token.
  clientLogin: async (phone) => {
    const r = unwrap(await sb.rpc('client_login', { p_slug: slug, p_telefone: normPhone(phone) }));
    if (r?.error) throw new Error(r.error);
    return sessionOf(r);
  },
  // Cadastro da cliente nova nesta empresa (nome + telefone), uma única vez: client_register(p_slug, p_nome, p_telefone).
  // Erros no JSON: INVALID_NAME, INVALID_PHONE, PHONE_EXISTS (telefone já cadastrado: entra pelo client_login).
  registerClient: async (name, phone) => {
    const r = unwrap(await sb.rpc('client_register', { p_slug: slug, p_nome: name.trim(), p_telefone: normPhone(phone) }));
    if (r?.error === 'PHONE_EXISTS') return remote.clientLogin(phone);
    if (r?.error) throw new Error(r.error);
    return sessionOf(r);
  },
  clientLogout: async (client) => {
    if (client?.token) await sb.rpc('client_logout', { p_token: client.token });
  },
  // público: serviços ativos da empresa do slug (servicos_publicos, 004).
  // painel (all): todos os serviços da empresa do admin, inclusive inativos (tabela, filtrada por empresa_id).
  listServices: async ({ all = false } = {}) => {
    if (all) return unwrap(await sb.from('services').select('*').eq('empresa_id', empresaId()).order('sort_order').order('name'));
    return unwrap(await sb.rpc('servicos_publicos', { p_slug: slug })) || [];
  },
  busySlots: async (key) => unwrap(await sb.rpc('busy_slots', { p_slug: slug, p_day: key })),
  // ocupados de um intervalo de dias, agrupados por dia. Usa busy_slots_range (migration-05); sem ela, consulta dia a dia.
  busyRange: async (from, to) => {
    const { data, error } = await sb.rpc('busy_slots_range', { p_slug: slug, p_from: from, p_to: to });
    if (!error) return (data || []).reduce((acc, b) => { (acc[dayKeyOf(b.starts_at)] ||= []).push(b); return acc; }, {});
    const keys = [];
    for (const d = new Date(`${from}T12:00:00`); d <= new Date(`${to}T12:00:00`); d.setDate(d.getDate() + 1)) keys.push(d.toLocaleDateString('sv-SE'));
    const lists = await Promise.all(keys.map((k) => remote.busySlots(k)));
    return Object.fromEntries(keys.map((k, i) => [k, lists[i]]));
  },
  dayOverrides: async (from, to) => {
    const rows = unwrap(await sb.rpc('day_overrides_between', { p_slug: slug, p_from: from, p_to: to }));
    return Object.fromEntries(rows.map((r) => [r.day, r.open]));
  },
  // se o valor pedido e o padrao da semana, remove a excecao; senao grava (unicidade (empresa_id, day), 003)
  setDayOpen: async (key, open) => {
    const E = empresaId();
    return unwrap(open === isOpenDay(key)
      ? await sb.from('day_overrides').delete().eq('empresa_id', E).eq('day', key)
      : await sb.from('day_overrides').upsert({ empresa_id: E, day: key, open }, { onConflict: 'empresa_id,day' }));
  },
  slotHours: async () => unwrap(await sb.rpc('slot_hours', { p_slug: slug })),
  // configuração de horários padrão (app_settings, unicidade (empresa_id, key), 003)
  saveSlotHours: async (hours) =>
    unwrap(await sb.from('app_settings').upsert({ empresa_id: empresaId(), key: 'slot_hours', value: hours.join(',') }, { onConflict: 'empresa_id,key' })),
  // horários de dias específicos: { 'YYYY-MM-DD': [horas] }
  dayHours: async (from, to) => {
    const rows = unwrap(await sb.rpc('day_slot_hours_between', { p_slug: slug, p_from: from, p_to: to }));
    return Object.fromEntries(rows.map((r) => [r.day, r.slots]));
  },
  saveDayHours: async (day, slots) =>
    unwrap(await sb.from('day_slot_hours').upsert({ empresa_id: empresaId(), day, slots }, { onConflict: 'empresa_id,day' })),
  clearDayHours: async (day) => unwrap(await sb.from('day_slot_hours').delete().eq('empresa_id', empresaId()).eq('day', day)),
  // serviceIds: o primeiro é o principal; os outros entram como extras (carrinho)
  book: async ({ client, serviceIds, startsAt }) =>
    unwrap(await sb.rpc('client_book', { p_slug: slug, p_token: client.token, p_service: serviceIds[0], p_starts: startsAt, p_extras: serviceIds.slice(1) })),
  myAppointments: async (client) => unwrap(await sb.rpc('client_appointments', { p_slug: slug, p_token: client.token })),
  cancelMyAppointment: async (client, id) => unwrap(await sb.rpc('client_cancel', { p_slug: slug, p_token: client.token, p_appointment: id })),

  // relatório do período, lido em páginas de 1000 (limite do Supabase por consulta)
  adminReport: async (fromISO, toISO) => {
    const E = empresaId();
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const page = unwrap(
        await sb.from('appointments').select('id, client_id, service_name, price_min, final_price, extras, status, starts_at, ends_at, clients(name, phone)')
          .eq('empresa_id', E).gte('starts_at', fromISO).lt('starts_at', toISO).order('starts_at').range(from, from + 999),
      );
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  },
  // lista completa em páginas de 1000 (limite do Supabase por consulta)
  adminClients: async () => {
    const E = empresaId();
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const page = unwrap(await sb.from('clients').select('id, name, phone, created_at, appointments(status, starts_at, service_name)').eq('empresa_id', E).order('id').range(from, from + 999));
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  },
  // mensagem em massa: uma linha na fila por cliente da empresa, com o {nome} trocado pelo primeiro nome dela
  adminBulkMessage: async (body) => {
    const E = empresaId();
    // o Supabase devolve no máximo 1000 linhas por consulta: lê em páginas para pegar todas as clientes
    const clients = [];
    for (let from = 0; ; from += 1000) {
      const page = unwrap(await sb.from('clients').select('id, name').eq('empresa_id', E).order('id').range(from, from + 999));
      clients.push(...page);
      if (page.length < 1000) break;
    }
    const campaign = crypto.randomUUID();
    const rows = clients.map((c) => ({
      empresa_id: E, client_id: c.id, kind: 'promo', dedup_key: `promo:${campaign}:${c.id}`,
      body: body.replaceAll('{nome}', c.name.split(' ')[0]),
    }));
    for (let i = 0; i < rows.length; i += 500) unwrap(await sb.from('message_outbox').insert(rows.slice(i, i + 500)));
    return rows.length;
  },
  // alterações do painel: filtradas pela empresa do admin (empresa_id nunca é trocado por aqui)
  adminUpdateAppointment: async (id, patch) => unwrap(await sb.from('appointments').update(patch).eq('id', id).eq('empresa_id', empresaId())),
  adminUpdateClient: async (id, { name, phone }) =>
    unwrap(await sb.from('clients').update({ name: name.trim(), phone: normPhone(phone) }).eq('id', id).eq('empresa_id', empresaId())),
  // apaga a cliente, o histórico de agendamentos, as mensagens e as fotos dela (cascade no banco).
  // Os arquivos das fotos dela no Storage são removidos depois (o cascade só apaga as linhas).
  adminDeleteClient: async (id) => {
    const E = empresaId();
    const { data: fotos } = await sb.from('gallery_photos').select('path').eq('empresa_id', E).eq('client_id', id);
    unwrap(await sb.from('clients').delete().eq('id', id).eq('empresa_id', E));
    if (fotos?.length) await sb.storage.from('galeria').remove(fotos.map((f) => f.path));
  },
  // cadastro sem agendamento; telefone já existente não é sobrescrito.
  // register_client(p_empresa, p_name, p_phone): a cliente nasce com o empresa_id da empresa do admin.
  adminRegisterClient: async ({ name, phone }) => {
    if (await remote.adminFindClient(phone)) throw new Error('PHONE_EXISTS');
    return unwrap(await sb.rpc('register_client', { p_empresa: empresaId(), p_name: name.trim(), p_phone: phone }));
  },
  // sessão salva no navegador só vale se o usuário administrar a empresa do endereço (slug)
  adminSession: async () => {
    if (!(await sb.auth.getSession()).data.session) return false;
    try {
      await resolverEmpresaDoAdmin();
      return true;
    } catch {
      return false;
    }
  },
  // login normal do Supabase Auth (e-mail + senha de cada pessoa); depois confere o vínculo com a empresa
  // do slug em empresa_admins. Sem vínculo: encerra a sessão e recusa (SEM_VINCULO).
  adminLogin: async (email, password) => {
    const e = String(email || '').trim();
    if (!e) throw new Error('EMAIL_VAZIO');
    const { error } = await sb.auth.signInWithPassword({ email: e, password });
    if (error) throw new Error('LOGIN_INVALIDO');
    try {
      await resolverEmpresaDoAdmin();
    } catch (err) {
      await sb.auth.signOut().catch(() => {});
      throw err;
    }
    return true;
  },
  adminLogout: async () => {
    empresaDoAdmin = null;
    await sb.auth.signOut();
  },
  adminAppointments: async (fromISO, toISO) =>
    unwrap(
      await sb.from('appointments').select('*, clients(name, phone)')
        .eq('empresa_id', empresaId()).eq('status', 'confirmed').gte('starts_at', fromISO).lt('starts_at', toISO).order('starts_at'),
    ),
  moveAppointment: async (id, startsAt, endsAt) =>
    unwrap(await sb.from('appointments').update({ starts_at: startsAt, ends_at: endsAt }).eq('id', id).eq('empresa_id', empresaId())),
  cancelAppointment: async (id) => unwrap(await sb.from('appointments').update({ status: 'cancelled' }).eq('id', id).eq('empresa_id', empresaId())),
  adminFindClient: async (phone) => unwrap(await sb.from('clients').select('*').eq('empresa_id', empresaId()).eq('phone', normPhone(phone)).maybeSingle()),
  // administradora lanca um agendamento recebido fora do app (cria a cliente se for nova)
  // services: o primeiro é o principal; os outros entram como complementos (extras)
  adminBook: async ({ name, phone, services, startsAt, endsAt }) => {
    const E = empresaId();
    const client = (await remote.adminFindClient(phone)) || unwrap(await sb.rpc('register_client', { p_empresa: E, p_name: name, p_phone: phone }));
    const [main, ...more] = services;
    const appointment = unwrap(
      await sb.from('appointments')
        .insert({ empresa_id: E, client_id: client.id, service_id: main.id, service_name: main.name, price_min: main.price_min, extras: more.map((x) => ({ name: x.name, price: Number(x.price_min) })), starts_at: startsAt, ends_at: endsAt })
        .select().single(),
    );
    return { client, appointment };
  },
  saveService: async (s) => {
    const E = empresaId();
    const row = { name: s.name, price_min: s.price_min, price_max: s.price_max || null, sort_order: s.sort_order ?? 0, active: s.active ?? true };
    for (const k of ['category', 'description', 'bookable']) if (s[k] !== undefined) row[k] = s[k] === '' ? null : s[k];
    if (row.category === null) delete row.category; // a coluna tem valor padrao
    return unwrap(s.id
      ? await sb.from('services').update(row).eq('id', s.id).eq('empresa_id', E)
      : await sb.from('services').insert({ ...row, empresa_id: E }));
  },
  deleteService: async (id) => unwrap(await sb.from('services').delete().eq('id', id).eq('empresa_id', empresaId())),
  // galeria pública da empresa do slug (aba Galeria das clientes e aba Fotos do painel): galeria_publica (004),
  // que só devolve fotos sem cliente (client_id nulo)
  listGallery: async () => {
    const rows = unwrap(await sb.rpc('galeria_publica', { p_slug: slug })) || [];
    return rows.map((r) => ({ id: r.id, path: r.path, url: sb.storage.from('galeria').getPublicUrl(r.path).data.publicUrl }));
  },
  // fotos vinculadas a uma cliente (painel; no máximo 10 por cliente, limite garantido no banco)
  listClientPhotos: async (clientId) => {
    const rows = unwrap(await sb.from('gallery_photos').select('id, path').eq('empresa_id', empresaId()).eq('client_id', clientId).order('created_at', { ascending: false }));
    return rows.map((r) => ({ id: r.id, path: r.path, url: sb.storage.from('galeria').getPublicUrl(r.path).data.publicUrl }));
  },
  // clientId opcional: sem ele a foto vai para a galeria da empresa. Com 10 fotos na cliente o banco
  // recusa com LIMITE_10_FOTOS; nesse caso o arquivo recém-enviado ao Storage é removido.
  // O arquivo vai para a pasta da empresa no bucket (<empresa_id>/...), pronta para policies de Storage por empresa.
  addGalleryPhoto: async (blob, clientId = null) => {
    const E = empresaId();
    const path = `${E}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    unwrap(await sb.storage.from('galeria').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' }));
    const { error } = await sb.from('gallery_photos').insert(clientId ? { empresa_id: E, path, client_id: clientId } : { empresa_id: E, path });
    if (error) {
      await sb.storage.from('galeria').remove([path]);
      throw new Error(String(error.message || '').includes(LIMITE_FOTOS) ? LIMITE_FOTOS : error.message);
    }
  },
  // só apaga o arquivo do Storage se a linha era mesmo da empresa do admin (e usa o caminho gravado no banco)
  deleteGalleryPhoto: async (id) => {
    const apagadas = unwrap(await sb.from('gallery_photos').delete().eq('id', id).eq('empresa_id', empresaId()).select('path')) || [];
    if (apagadas.length) await sb.storage.from('galeria').remove(apagadas.map((f) => f.path));
  },
};

/* ------------------------------ Demo (localStorage) ------------------------------ */
const KEY = CHAVES.demoDb;
const uid = () => crypto.randomUUID();
// sem serviços fixos no código: no modo demo a administradora cadastra os serviços na aba Serviços
const seed = () => ({ clients: [], appointments: [], services: [] });
const load = () => {
  try { return JSON.parse(localStorage.getItem(KEY)) || seed(); } catch { return seed(); }
};
const save = (db) => localStorage.setItem(KEY, JSON.stringify(db));
const overlaps = (db, startsAt, endsAt, ignoreId) =>
  db.appointments.some(
    (a) => a.status === 'confirmed' && a.id !== ignoreId && new Date(a.starts_at) < new Date(endsAt) && new Date(a.ends_at) > new Date(startsAt),
  );
// fim do horário que começa em startsAt (do dia ou do padrão); null se essa hora não é um horário
const slotEnd = (startsAt) => slotsOfDay(dayKeyOf(startsAt)).find((x) => x.iso === startsAt)?.end ?? null;
const busyOf = (a) => ({ starts_at: a.starts_at, ends_at: a.ends_at });

const demo = {
  // no modo demo os dados da empresa vêm só de src/config/empresa.js
  empresaPublica: async () => null,
  // mesmo fluxo do Supabase: entra só com telefone; sem cadastro -> CLIENT_NOT_FOUND
  clientLogin: async (phone) => {
    const c = load().clients.find((x) => x.phone === normPhone(phone));
    if (!c) throw new Error('CLIENT_NOT_FOUND');
    return { ...c, isNew: false };
  },
  registerClient: async (name, phone) => {
    const db = load();
    const p = normPhone(phone);
    let c = db.clients.find((x) => x.phone === p);
    const isNew = !c;
    if (!c) db.clients.push((c = { id: uid(), name: name.trim(), phone: p, created_at: new Date().toISOString() }));
    save(db);
    return { ...c, isNew };
  },
  clientLogout: async () => {},
  listServices: async ({ all = false } = {}) =>
    load().services.filter((s) => all || s.active).sort((a, b) => a.sort_order - b.sort_order),
  busySlots: async (key) =>
    load().appointments.filter((a) => a.status === 'confirmed' && dayKeyOf(a.starts_at) === key).map(busyOf),
  busyRange: async (from, to) =>
    load().appointments.filter((a) => a.status === 'confirmed').reduce((acc, a) => {
      const k = dayKeyOf(a.starts_at);
      if (k >= from && k <= to) (acc[k] ||= []).push(busyOf(a));
      return acc;
    }, {}),
  dayOverrides: async () => load().day_overrides || {},
  slotHours: async () => load().slot_hours || DEFAULT_SLOT_HOURS,
  saveSlotHours: async (hours) => {
    const db = load();
    db.slot_hours = hours;
    save(db);
  },
  dayHours: async (from, to) => Object.fromEntries(Object.entries(load().day_hours || {}).filter(([k]) => k >= from && k <= to)),
  saveDayHours: async (day, slots) => {
    const db = load();
    db.day_hours = { ...(db.day_hours || {}), [day]: slots };
    save(db);
  },
  clearDayHours: async (day) => {
    const db = load();
    delete (db.day_hours ||= {})[day];
    save(db);
  },
  setDayOpen: async (key, open) => {
    const db = load();
    db.day_overrides = db.day_overrides || {};
    if (open === isOpenDay(key)) delete db.day_overrides[key];
    else db.day_overrides[key] = open;
    save(db);
  },
  book: async ({ client, serviceIds, startsAt }) => {
    const db = load();
    const clientId = client.id;
    if (!db.clients.some((c) => c.id === clientId)) throw new Error('CLIENT_GONE');
    if ((db.day_overrides?.[dayKeyOf(startsAt)] ?? isOpenDay(dayKeyOf(startsAt))) === false) throw new Error('CLOSED_DAY');
    const endsAt = slotEnd(startsAt);
    if (!endsAt) throw new Error('INVALID_SLOT');
    if (overlaps(db, startsAt, endsAt)) throw new Error('SLOT_TAKEN');
    const [s, ...more] = serviceIds.map((id) => db.services.find((x) => x.id === id));
    const a = {
      id: uid(), client_id: clientId, service_id: s.id, service_name: s.name, price_min: s.price_min,
      extras: more.map((x) => ({ name: x.name, price: Number(x.price_min) })),
      starts_at: startsAt, ends_at: endsAt,
      status: 'confirmed', created_at: new Date().toISOString(),
    };
    db.appointments.push(a);
    save(db);
    return a;
  },
  myAppointments: async (client) =>
    load().appointments.filter((a) => a.client_id === client.id).sort((a, b) => b.starts_at.localeCompare(a.starts_at)),

  cancelMyAppointment: async (client, id) => {
    const db = load();
    const a = db.appointments.find((x) => x.id === id && x.client_id === client.id && x.status === 'confirmed' && new Date(x.starts_at) > new Date());
    if (!a) throw new Error('CANNOT_CANCEL');
    a.status = 'cancelled';
    save(db);
  },

  adminReport: async (fromISO, toISO) => {
    const db = load();
    return db.appointments
      .filter((a) => a.starts_at >= fromISO && a.starts_at < toISO)
      .map((a) => ({ ...a, clients: db.clients.find((c) => c.id === a.client_id) }));
  },
  adminUpdateAppointment: async (id, patch) => {
    const db = load();
    Object.assign(db.appointments.find((a) => a.id === id), patch);
    save(db);
  },
  adminUpdateClient: async (id, { name, phone }) => {
    const db = load();
    const p = normPhone(phone);
    if (db.clients.some((c) => c.phone === p && c.id !== id)) throw new Error('PHONE_EXISTS');
    Object.assign(db.clients.find((c) => c.id === id), { name: name.trim(), phone: p });
    save(db);
  },
  adminDeleteClient: async (id) => {
    const db = load();
    db.clients = db.clients.filter((c) => c.id !== id);
    db.appointments = db.appointments.filter((a) => a.client_id !== id);
    save(db);
  },
  adminBulkMessage: async (body) => {
    const db = load();
    const campaign = uid();
    // no Supabase o {empresa} é trocado pelo gatilho do banco (migration-13); no demo, aqui mesmo
    const text = body.replaceAll('{empresa}', empresa.nome);
    const rows = db.clients.map((c) => ({ id: uid(), client_id: c.id, kind: 'promo', body: text.replaceAll('{nome}', c.name.split(' ')[0]), dedup_key: `promo:${campaign}:${c.id}` }));
    db.outbox = [...(db.outbox || []), ...rows];
    save(db);
    return rows.length;
  },
  adminClients: async () => {
    const db = load();
    return db.clients.map((c) => ({ ...c, appointments: db.appointments.filter((a) => a.client_id === c.id) }));
  },
  // sem senha fixa: no modo demo o acesso de administrador fica desabilitado (exige o banco configurado)
  adminSession: async () => false,
  adminLogin: async () => {
    const e = new Error('Acesso de administrador indisponível no modo demo: configure o banco (VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no .env).');
    e.code = 'DEMO_ADMIN_DESABILITADO';
    throw e;
  },
  adminLogout: async () => sessionStorage.removeItem(CHAVES.demoAdmin),
  adminAppointments: async (fromISO, toISO) => {
    const db = load();
    return db.appointments
      .filter((a) => a.status === 'confirmed' && a.starts_at >= fromISO && a.starts_at < toISO)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
      .map((a) => ({ ...a, clients: db.clients.find((c) => c.id === a.client_id) }));
  },
  moveAppointment: async (id, startsAt, endsAt) => {
    const db = load();
    if (overlaps(db, startsAt, endsAt, id)) throw new Error('SLOT_TAKEN');
    const a = db.appointments.find((x) => x.id === id);
    a.starts_at = startsAt;
    a.ends_at = endsAt;
    save(db);
  },
  cancelAppointment: async (id) => {
    const db = load();
    db.appointments.find((x) => x.id === id).status = 'cancelled';
    save(db);
  },
  adminFindClient: async (phone) => load().clients.find((c) => c.phone === normPhone(phone)) || null,
  adminRegisterClient: async ({ name, phone }) => {
    const db = load();
    const p = normPhone(phone);
    if (db.clients.some((c) => c.phone === p)) throw new Error('PHONE_EXISTS');
    const client = { id: uid(), name: name.trim(), phone: p, created_at: new Date().toISOString() };
    db.clients.push(client);
    save(db);
    return client;
  },
  adminBook: async ({ name, phone, services, startsAt, endsAt }) => {
    const db = load();
    if (overlaps(db, startsAt, endsAt)) throw new Error('SLOT_TAKEN');
    const p = normPhone(phone);
    let client = db.clients.find((c) => c.phone === p);
    if (!client) db.clients.push((client = { id: uid(), name: name.trim(), phone: p, created_at: new Date().toISOString() }));
    const [main, ...more] = services;
    const appointment = {
      id: uid(), client_id: client.id, service_id: main.id, service_name: main.name, price_min: main.price_min,
      extras: more.map((x) => ({ name: x.name, price: Number(x.price_min) })),
      starts_at: startsAt, ends_at: endsAt,
      status: 'confirmed', created_at: new Date().toISOString(),
    };
    db.appointments.push(appointment);
    save(db);
    return { client, appointment };
  },
  saveService: async (s) => {
    const db = load();
    const row = { name: s.name, price_min: Number(s.price_min), price_max: s.price_max ? Number(s.price_max) : null, active: s.active ?? true };
    if (s.id) Object.assign(db.services.find((x) => x.id === s.id), row);
    else db.services.push({ id: uid(), sort_order: db.services.length + 1, ...row });
    save(db);
  },
  deleteService: async (id) => {
    const db = load();
    db.services = db.services.filter((x) => x.id !== id);
    save(db);
  },
  listGallery: async () => JSON.parse(localStorage.getItem(CHAVES.demoGaleria) || '[]').filter((p) => !p.client_id),
  listClientPhotos: async (clientId) => JSON.parse(localStorage.getItem(CHAVES.demoGaleria) || '[]').filter((p) => p.client_id === clientId),
  addGalleryPhoto: async (blob, clientId = null) => {
    const list = JSON.parse(localStorage.getItem(CHAVES.demoGaleria) || '[]');
    if (clientId && list.filter((p) => p.client_id === clientId).length >= MAX_FOTOS_CLIENTE) throw new Error(LIMITE_FOTOS);
    const url = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
    list.unshift({ id: uid(), path: null, url, client_id: clientId || null });
    localStorage.setItem(CHAVES.demoGaleria, JSON.stringify(list));
  },
  deleteGalleryPhoto: async (id) => {
    const list = JSON.parse(localStorage.getItem(CHAVES.demoGaleria) || '[]');
    localStorage.setItem(CHAVES.demoGaleria, JSON.stringify(list.filter((p) => p.id !== id)));
  },
};

export const api = isDemo ? demo : remote;
