import { supabase } from '../../shared/supabase.js';

const byId = (id) => document.getElementById(id);
const login = byId('login');
const workspace = byId('workspace');
const create = byId('create');
const review = byId('review');
const statusLine = byId('status');
const statusLabels = {
  queued: '依頼済み', running: '実行中', review: '結果確認待ち', done: '確認済み', failed: '失敗',
};
const perPage = 30;
const columns = 'id,parent_id,title,repo_url,instructions,status,reference,report,revision,created_at';
let userId;
let selected;
let followUp;
let count = perPage;
let busy = false;

function message(text) {
  statusLine.textContent = text;
}

async function run(action, failure) {
  if (busy) return;
  busy = true;
  workspace.inert = true;
  login.inert = true;
  try {
    await action();
  } catch (error) {
    message(error instanceof DisplayError ? error.message : failure);
  } finally {
    workspace.inert = false;
    login.inert = false;
    busy = false;
  }
}

class DisplayError extends Error {}

function table() {
  return supabase.from('research_runs');
}

function setFollowUp(run) {
  followUp = run;
  byId('create-title').textContent = run ? `追加指示 · ${run.title}` : '新しい依頼';
  byId('cancel-follow-up').hidden = !run;
  if (run) create.elements.repo.value = run.repo_url ?? '';
}

function renderDetail(run) {
  selected = run;
  byId('detail').hidden = !run;
  byId('empty-detail').hidden = Boolean(run);
  byId('detail-title').textContent = run?.title ?? '依頼の詳細';
  for (const button of byId('runs').querySelectorAll('button')) {
    button.setAttribute('aria-current', String(button.dataset.id === run?.id));
  }
  if (!run) {
    review.reset();
    byId('run-meta').textContent = '';
    byId('instructions').textContent = '';
    return;
  }
  const date = new Date(run.created_at).toLocaleString('ja-JP');
  byId('run-meta').textContent = [date, run.repo_url].filter(Boolean).join(' · ');
  byId('instructions').textContent = run.instructions;
  byId('open-parent').hidden = !run.parent_id;
  byId('download').disabled = !run.report;
  review.elements.status.value = run.status;
  review.elements.reference.value = run.reference;
  review.elements.report.value = run.report;
}

async function refreshRuns() {
  const { data, error } = await table().select('id,title,status')
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(0, count);
  if (error) throw error;
  const list = byId('runs');
  list.replaceChildren();
  if (!data.length) {
    const empty = document.createElement('li');
    empty.textContent = '依頼はまだありません。';
    list.append(empty);
  }
  for (const row of data.slice(0, count)) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.id = row.id;
    button.textContent = `${row.title} · ${statusLabels[row.status]}`;
    button.setAttribute('aria-current', String(row.id === selected?.id));
    item.append(button);
    list.append(item);
  }
  byId('more').hidden = data.length <= count;
}

async function openRun(id) {
  const { data, error } = await table().select(columns).eq('id', id).single();
  if (error) throw error;
  renderDetail(data);
}

function draftChanged() {
  return selected && (
    review.elements.status.value !== selected.status ||
    review.elements.reference.value !== selected.reference ||
    review.elements.report.value !== selected.report
  );
}

function okayToDiscard() {
  return !draftChanged() || window.confirm('保存していない進捗・結果を破棄しますか？');
}

async function showSession(session) {
  const next = session?.user.id;
  if (!next || next !== userId) {
    renderDetail(null);
    create.reset();
    setFollowUp(null);
    byId('runs').replaceChildren();
  }
  userId = next;
  login.hidden = Boolean(userId);
  workspace.hidden = !userId;
  if (userId) {
    await refreshRuns();
    message('ログイン済み');
  } else {
    message('研究作業記録を開くにはログインしてください。');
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
      throw new DisplayError('ログインしました。依頼一覧を取得できませんでした。');
    }
  }, 'ログインできませんでした。');
});

byId('logout').addEventListener('click', () => {
  if (!okayToDiscard()) return;
  run(async () => {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) throw error;
    await showSession(null);
  }, 'ログアウトできませんでした。');
});

byId('reload').addEventListener('click', () => {
  if (!okayToDiscard()) return;
  run(async () => {
    await refreshRuns();
    if (selected) await openRun(selected.id);
    message('最新データを取得しました。');
  }, '最新データを取得できませんでした。');
});

byId('more').addEventListener('click', () => run(async () => {
  count += perPage;
  await refreshRuns();
}, '一覧の続きを取得できませんでした。'));

byId('runs').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-id]');
  if (!button || button.dataset.id === selected?.id || !okayToDiscard()) return;
  run(() => openRun(button.dataset.id), '依頼を読み込めませんでした。');
});

create.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!okayToDiscard()) return;
  run(async () => {
    const title = create.elements.title.value.trim();
    const instructions = create.elements.instructions.value.trim();
    const repoUrl = create.elements.repo.value.trim();
    if (!title || !instructions) throw new DisplayError('タイトルと指示を入力してください。');
    if (repoUrl) {
      const url = new URL(repoUrl);
      if (url.origin !== 'https://github.com' || url.username || url.password ||
          url.search || url.hash || !/^\/[\w.-]+\/[\w.-]+\/?$/.test(url.pathname)) {
        throw new DisplayError('GitHub のリポジトリURLを入力してください。');
      }
    }
    const { data, error } = await table().insert({
      owner_id: userId, parent_id: followUp?.id ?? null, title,
      instructions, repo_url: repoUrl || null,
    }).select(columns).single();
    if (error) throw error;
    create.reset();
    setFollowUp(null);
    renderDetail(data);
    try {
      await refreshRuns();
      message('依頼を保存しました。');
    } catch {
      message('依頼を保存しました。一覧を更新するには「最新データを取得」を押してください。');
    }
  }, '依頼を保存できませんでした。入力はこの画面に残っています。');
});

review.addEventListener('submit', (event) => {
  event.preventDefault();
  run(async () => {
    const { data, error } = await table().update({
      status: review.elements.status.value,
      reference: review.elements.reference.value.trim(),
      report: review.elements.report.value,
      revision: selected.revision + 1,
    }).eq('id', selected.id).eq('revision', selected.revision).select(columns).maybeSingle();
    if (error) throw error;
    if (!data) {
      throw new DisplayError('別の端末で更新されました。入力をコピーしてから、最新データを取得してください。');
    }
    renderDetail(data);
    const button = [...byId('runs').querySelectorAll('button')].find((item) => item.dataset.id === data.id);
    if (button) button.textContent = `${data.title} · ${statusLabels[data.status]}`;
    message('進捗と結果を保存しました。');
  }, '保存できませんでした。入力はこの画面に残っています。');
});

byId('follow-up').addEventListener('click', () => {
  setFollowUp(selected);
  create.elements.title.focus();
});
byId('cancel-follow-up').addEventListener('click', () => setFollowUp(null));
byId('open-parent').addEventListener('click', () => {
  if (!okayToDiscard()) return;
  run(() => openRun(selected.parent_id), '元の依頼を読み込めませんでした。');
});

byId('copy-request').addEventListener('click', () => run(async () => {
  const lines = [`# ${selected.title}`, `依頼ID: ${selected.id}`];
  if (selected.repo_url) lines.push(`GitHub: ${selected.repo_url}`);
  if (selected.parent_id) lines.push(`元の依頼ID: ${selected.parent_id}`);
  lines.push('', '## 指示', selected.instructions, '', '## 結果に含める項目',
    '使用したコミット、実行環境、ジョブIDまたはPID、ログ・出力先、結果、再現手順を Markdown でまとめてください。');
  await navigator.clipboard.writeText(lines.join('\n'));
  message('依頼をコピーしました。');
}, 'クリップボードにコピーできませんでした。'));

byId('import-report').addEventListener('change', (event) => {
  const input = event.target;
  const [file] = input.files;
  input.value = '';
  if (!file) return;
  run(async () => {
    if (file.size > 400000) throw new DisplayError('結果ファイルは最大10万文字です。');
    const text = await file.text();
    if (text.length > 100000) throw new DisplayError('結果ファイルは最大10万文字です。');
    if (draftChanged() && review.elements.report.value !== selected.report &&
        !window.confirm('未保存の結果をファイルの内容で置き換えますか？')) return;
    review.elements.report.value = text;
    message('結果を取り込みました。「進捗と結果を保存」を押してください。');
  }, '結果ファイルを読み込めませんでした。');
});

byId('download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([selected.report], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `research-${selected.id}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

await run(async () => {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  await showSession(data.session);
}, '接続または依頼一覧の取得に失敗しました。');
