import { supabase } from '../../shared/supabase.js';

const byId = (id) => document.getElementById(id);
const login = byId('login');
const workspace = byId('workspace');
const dateInput = byId('date');
const editor = byId('editor');
const edit = byId('edit');
const perPage = 50;
const kinds = {
  plan: { table: 'exercise_plans', date: 'plan_date', label: '予定' },
  record: { table: 'exercise_records', date: 'record_date', label: '達成記録' },
};
let userId;
let today = japanToday();
let day = today;
let view = 'day';
let historyCount = perPage;
let editing;
let busy = false;

class DisplayError extends Error {}

// Days are plain YYYY-MM-DD strings. "Today" is always the date in Japan, so
// every device agrees on it whatever its own time zone is.
function japanToday() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
}

function shiftDay(value, amount) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function dayText(value) {
  const text = new Date(`${value}T00:00:00Z`).toLocaleDateString('ja-JP', {
    timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short',
  });
  return value === today ? `今日 · ${text}` : text;
}

function message(text) {
  byId(editor.open ? 'edit-status' : 'status').textContent = text;
}

async function run(action, failure) {
  if (busy) return;
  busy = true;
  for (const area of [workspace, login, edit]) area.inert = true;
  try {
    await action();
  } catch (error) {
    message(error instanceof DisplayError ? error.message : failure);
  } finally {
    for (const area of [workspace, login, edit]) area.inert = false;
    busy = false;
  }
}

async function query(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const urlPattern = /https?:\/\/[^\s<>"「」（）、。]+/g;

// Returns { id, start } for a link to one YouTube video, otherwise null.
function youtubeVideo(address) {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const [, first, second] = url.pathname.split('/');
  let id;
  if (host === 'youtu.be') id = first;
  else if (host === 'youtube.com' && first === 'watch') id = url.searchParams.get('v');
  else if (host === 'youtube.com' && ['shorts', 'live', 'embed'].includes(first)) id = second;
  if (!/^[\w-]{11}$/.test(id ?? '')) return null;
  const start = url.searchParams.get('t') ?? '';
  return { id, start: /^\w+$/.test(start) ? start : '' };
}

// Share links carry tracking and playlist parameters that can exceed the title limit.
function shortenVideoLinks(text) {
  return text.replace(urlPattern, (address) => {
    const video = youtubeVideo(address);
    if (!video) return address;
    return `https://youtu.be/${video.id}${video.start ? `?t=${video.start}` : ''}`;
  });
}

function readTitle(input) {
  const title = shortenVideoLinks(input.value.trim());
  if (!title) throw new DisplayError('内容を入力してください。');
  if (title.length > 120) throw new DisplayError('内容は120文字までです。長い文章やURLはメモに書いてください。');
  return title;
}

function linkTo(address) {
  const video = youtubeVideo(address);
  const link = element('a', video ? 'YouTubeで開く' : new URL(address).hostname, 'link');
  link.href = address;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  if (video) {
    const image = element('img');
    image.src = `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`;
    image.alt = '';
    image.width = 96;
    image.height = 54;
    link.prepend(image);
  }
  return link;
}

// Shows the row's text with its URLs moved below it as links.
function entry(row, onOpen) {
  const addresses = `${row.title}\n${row.note}`.match(urlPattern)?.filter((url) => URL.canParse(url)) ?? [];
  const withoutLinks = (text) => addresses.reduce((rest, url) => rest.replace(url, ''), text).trim();
  const node = element('div', '', 'entry');
  const title = withoutLinks(row.title) || (youtubeVideo(row.title.trim()) ? 'YouTube動画' : 'リンク');
  const text = element(onOpen ? 'button' : 'div', title, 'text');
  if (onOpen) {
    text.type = 'button';
    text.addEventListener('click', onOpen);
  }
  const note = withoutLinks(row.note);
  if (note) text.append(element('small', note));
  node.append(text, ...[...new Set(addresses)].map(linkTo));
  return node;
}

function fill(list, items, emptyText) {
  list.replaceChildren(...items);
  if (!items.length) list.append(element('li', emptyText, 'empty'));
}

async function loadDay() {
  const plans = await query(supabase.from('exercise_plans')
    .select('id,plan_date,title,note,revision,exercise_records(record_date)')
    .eq('plan_date', day).order('created_at').order('id'));
  const records = await query(supabase.from('exercise_records')
    .select('id,record_date,title,note,revision,plan_id')
    .eq('record_date', day).order('created_at').order('id'));

  dateInput.value = day;
  byId('day-label').textContent = dayText(day);
  fill(byId('plans'), plans.map((plan) => {
    const item = element('li');
    item.append(entry(plan, () => openEditor('plan', plan)));
    const record = plan.exercise_records; // one object or null: plan_id is unique
    if (record) {
      const other = record.record_date === day ? '' : `（${dayText(record.record_date)}）`;
      item.append(element('span', `✓ 達成${other}`, 'done'));
    } else {
      const button = element('button', '達成', 'main');
      button.type = 'button';
      button.setAttribute('aria-label', `${plan.title}を達成として記録`);
      button.addEventListener('click', () => achieve(plan));
      item.append(button);
    }
    return item;
  }), '予定はありません。');
  fill(byId('records'), records.map((record) => {
    const item = element('li');
    item.append(entry(record, () => openEditor('record', record)));
    if (record.plan_id) item.append(element('span', '予定から', 'empty'));
    return item;
  }), '記録はまだありません。');
}

async function loadHistory() {
  const rows = await query(supabase.from('exercise_records')
    .select('id,record_date,title,note').lte('record_date', today)
    .order('record_date', { ascending: false }).order('created_at').order('id')
    .range(0, historyCount));
  const shown = rows.slice(0, historyCount);
  const nodes = [];
  for (const date of new Set(shown.map((row) => row.record_date))) {
    const open = element('button', dayText(date));
    open.type = 'button';
    open.addEventListener('click', () => run(() => show('day', date), '読み込めませんでした。'));
    const list = element('ul');
    list.append(...shown.filter((row) => row.record_date === date).map((row) => {
      const item = element('li');
      item.append(entry(row));
      return item;
    }));
    nodes.push(open, list);
  }
  byId('history').replaceChildren(...(nodes.length ? nodes : [element('p', '記録はまだありません。', 'empty')]));
  byId('more').hidden = rows.length <= historyCount;
}

async function load() {
  const now = japanToday();
  if (day === today) day = now;
  today = now;
  await (view === 'day' ? loadDay() : loadHistory());
}

async function show(nextView, nextDay = day) {
  const before = { view, day };
  view = nextView;
  day = nextDay;
  try {
    await load();
  } catch (error) {
    ({ view, day } = before);
    dateInput.value = day;
    throw error;
  }
  byId('day-view').hidden = view !== 'day';
  byId('history-view').hidden = view !== 'history';
  byId('show-day').setAttribute('aria-pressed', String(view === 'day'));
  byId('show-history').setAttribute('aria-pressed', String(view === 'history'));
  message('');
}

// The write has already succeeded here, so a failed reload must not look like a failed save.
async function reloadAfter(text) {
  try {
    await load();
    message(text);
  } catch {
    message(`${text}表示を更新するには「最新データを取得」を押してください。`);
  }
}

function achieve(plan) {
  run(async () => {
    const { error } = await supabase.from('exercise_records').insert({
      owner_id: userId, plan_id: plan.id, record_date: japanToday(), title: plan.title, note: plan.note,
    });
    if (error && error.code !== '23505') throw error;
    await reloadAfter(error ? 'この予定は達成済みです。' : '達成を今日の日付で記録しました。');
  }, '記録できませんでした。');
}

function openEditor(kind, row) {
  editing = { kind, row };
  byId('editor-title').textContent = `${kinds[kind].label}を編集`;
  byId('edit-status').textContent = '';
  edit.elements.date.value = row[kinds[kind].date];
  edit.elements.title.value = row.title;
  edit.elements.note.value = row.note;
  editor.showModal();
}

async function writeEdited(change, text) {
  const { kind, row } = editing;
  const rows = await query(change(supabase.from(kinds[kind].table))
    .eq('id', row.id).eq('revision', row.revision).select('id'));
  if (!rows.length) {
    throw new DisplayError('別の端末で更新されました。閉じて最新データを取得してから、もう一度編集してください。');
  }
  editor.close();
  await reloadAfter(text);
}

function bindAdd(form, kind) {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(async () => {
      const title = readTitle(form.elements.title);
      await query(supabase.from(kinds[kind].table)
        .insert({ owner_id: userId, [kinds[kind].date]: day, title }));
      form.reset();
      await reloadAfter(`${kinds[kind].label}を保存しました。`);
    }, '保存できませんでした。入力はこの画面に残っています。');
  });
}

async function showSession(session) {
  userId = session?.user.id;
  login.hidden = Boolean(userId);
  workspace.hidden = !userId;
  if (userId) {
    await show('day', japanToday());
  } else {
    for (const id of ['plans', 'records', 'history']) byId(id).replaceChildren();
    byId('add-plan').reset();
    byId('add-record').reset();
    message('予定と記録を開くにはログインしてください。');
  }
}

login.addEventListener('submit', (event) => {
  event.preventDefault();
  run(async () => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: login.elements.email.value.trim(),
      password: login.elements.password.value,
    });
    login.elements.password.value = '';
    if (error) throw error;
    try {
      await showSession(data.session);
    } catch {
      throw new DisplayError('ログインしました。予定と記録を取得できませんでした。');
    }
  }, 'ログインできませんでした。');
});

byId('logout').addEventListener('click', () => run(async () => {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw error;
  await showSession(null);
}, 'ログアウトできませんでした。'));

edit.addEventListener('submit', (event) => {
  event.preventDefault();
  run(async () => {
    const title = readTitle(edit.elements.title);
    await writeEdited((table) => table.update({
      [kinds[editing.kind].date]: edit.elements.date.value,
      title,
      note: edit.elements.note.value.trim(),
      revision: editing.row.revision + 1,
    }), '保存しました。');
  }, '保存できませんでした。入力はこの画面に残っています。');
});

byId('delete').addEventListener('click', () => {
  if (!window.confirm(`この${kinds[editing.kind].label}を削除しますか？`)) return;
  run(() => writeEdited((table) => table.delete(), '削除しました。'), '削除できませんでした。');
});

byId('cancel').addEventListener('click', () => editor.close());
bindAdd(byId('add-plan'), 'plan');
bindAdd(byId('add-record'), 'record');

const goTo = (nextView, nextDay) => run(() => show(nextView, nextDay), '読み込めませんでした。');
byId('previous').addEventListener('click', () => goTo('day', shiftDay(day, -1)));
byId('next').addEventListener('click', () => goTo('day', shiftDay(day, 1)));
byId('today').addEventListener('click', () => goTo('day', japanToday()));
dateInput.addEventListener('change', () => {
  if (dateInput.value) goTo('day', dateInput.value);
  else dateInput.value = day;
});
byId('show-day').addEventListener('click', () => goTo('day'));
byId('show-history').addEventListener('click', () => goTo('history'));
byId('more').addEventListener('click', () => {
  historyCount += perPage;
  goTo('history');
});
byId('reload').addEventListener('click', () => run(async () => {
  await load();
  message('最新データを取得しました。');
}, '最新データを取得できませんでした。'));

// Picks up changes from the other device when this screen is opened again.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && userId && !editor.open) {
    run(load, '最新データを取得できませんでした。');
  }
});

await run(async () => {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  await showSession(data.session);
}, '接続または読み込みに失敗しました。');
