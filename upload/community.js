/* ---------- 커뮤니티 (Supabase) ---------- */
// 아래 두 값은 앱에 넣는 공개용 값이다. 접근 권한은 서버의 RLS 규칙이 정한다.
const SUPABASE_URL = 'https://btbkmkgcjrxrfxpqrsfm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_5Z9YvGhYWRg-o0eY_mNGyw_6dui7eqQ';

let db = null, me = null, loading = null, loadId = 0;

const say2 = (id, text) => { $(id).textContent = text; };

function explain(error) {
  const text = error?.message || '';
  if (/Invalid login credentials/i.test(text)) return '이메일 또는 비밀번호가 맞지 않아요.';
  if (/Email not confirmed/i.test(text)) return '메일함에서 확인 링크를 먼저 눌러 주세요.';
  if (/already registered/i.test(text)) return '이미 가입한 이메일이에요. 로그인해 주세요.';
  if (/rate limit|security purposes/i.test(text)) return '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.';
  if (/not authorized/i.test(text)) return '이 이메일로는 확인 메일을 보낼 수 없어요. 메일 발송 설정이 필요해요.';
  if (/password/i.test(text)) return '비밀번호는 6자 이상으로 더 복잡하게 만들어 주세요.';
  return '서버 요청에 실패했어요. 인터넷을 확인해 주세요.';
}

function connect() {
  if (db) return Promise.resolve(db);
  loading ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';
    script.onload = () => {
      db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
      db.auth.onAuthStateChange((event, session) => {
        me = session?.user || null;
        setTimeout(refresh); // 콜백 안에서 바로 요청하면 멈출 수 있다
      });
      resolve(db);
    };
    script.onerror = () => { loading = null; script.remove(); reject(new Error('load')); };
    document.head.append(script);
  });
  return loading;
}

/* ----- 화면 ----- */
function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}
function element(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

async function remove(table, id, photoPath) {
  if (!confirm(table === 'posts' ? '이 기록을 삭제할까요?' : '이 댓글을 삭제할까요?')) return;
  const { error } = await db.from(table).delete().eq('id', id);
  if (error) return say2('postMsg', explain(error));
  if (photoPath) await db.storage.from('photos').remove([photoPath]);
  refresh();
}

async function saveProfile() {
  const nickname = $('nick').value.trim() || '익명';
  store.set('nick', $('nick').value.trim());
  const { error } = await db.from('profiles').upsert({ id: me.id, nickname });
  if (error) throw error;
}

/* ----- 좋아요와 베스트 댓글 ----- */
let likes = null; // 서버에 좋아요 표가 없으면 null로 두고 버튼을 숨긴다

async function loadLikes(posts) {
  const top = await db.from('comment_like_counts').select('*')
    .order('likes', { ascending: false }).order('comment_id').limit(5);
  if (top.error) return { likes: null, best: [] };
  const ids = posts.flatMap((p) => p.comments.map((c) => c.id));
  const topIds = top.data.map((row) => row.comment_id);
  const all = [...new Set([...ids, ...topIds])];
  if (!all.length) return { likes: { count: new Map(), mine: new Set() }, best: [] };
  const [counts, mine, comments] = await Promise.all([
    db.from('comment_like_counts').select('*').in('comment_id', all),
    db.from('comment_likes').select('comment_id').eq('user_id', me.id).in('comment_id', all),
    db.from('comments').select('*, profiles(nickname)').in('id', topIds),
  ]);
  if (counts.error || mine.error || comments.error) return { likes: null, best: [] };
  return {
    likes: {
      count: new Map(counts.data.map((row) => [row.comment_id, row.likes])),
      mine: new Set(mine.data.map((row) => row.comment_id)),
    },
    best: topIds.map((id) => comments.data.find((c) => c.id === id)).filter(Boolean),
  };
}

function likeButton(commentId) {
  const liked = likes.mine.has(commentId);
  const b = button(`👍 ${likes.count.get(commentId) || 0}`, async () => {
    b.disabled = true;
    const { error } = liked
      ? await db.from('comment_likes').delete().eq('comment_id', commentId).eq('user_id', me.id)
      : await db.from('comment_likes').insert({ comment_id: commentId });
    if (error) { b.disabled = false; return say2('feedMsg', explain(error)); }
    refresh();
  });
  b.className = 'like';
  b.setAttribute('aria-label', '좋아요');
  b.setAttribute('aria-pressed', liked);
  return b;
}

function showBest(best) {
  $('best').hidden = !best.length;
  $('bestList').replaceChildren(...best.map((c, i) => {
    const row = document.createElement('li');
    const text = document.createElement('p');
    text.append(element('b', c.profiles?.nickname || '익명'), element('span', c.body));
    row.append(element('em', `${i + 1}위`), text, likeButton(c.id));
    return row;
  }));
}

function commentBox(post) {
  const box = document.createElement('div');
  box.className = 'comments';
  [...post.comments].sort((a, b) => a.id - b.id).forEach((c) => {
    const line = document.createElement('div');
    line.append(element('b', c.profiles?.nickname || '익명'), element('span', c.body));
    if (likes) line.append(likeButton(c.id));
    if (c.user_id === me.id) {
      const x = button('✕', () => remove('comments', c.id));
      x.setAttribute('aria-label', '댓글 삭제');
      line.append(x);
    }
    box.append(line);
  });
  const form = document.createElement('form');
  const input = document.createElement('input');
  const send = element('button', '등록');
  input.maxLength = 200;
  input.placeholder = '댓글 달기';
  input.autocomplete = 'off';
  form.append(input, send);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = input.value.trim();
    if (!body || send.disabled) return;
    send.disabled = true;
    try {
      await saveProfile();
      const { error } = await db.from('comments').insert({ post_id: post.id, body });
      if (error) throw error;
      await refresh();
    } catch (error) {
      say2('postMsg', explain(error));
      input.setCustomValidity(explain(error));
      input.reportValidity();
      send.disabled = false;
    }
  });
  input.addEventListener('input', () => input.setCustomValidity(''));
  box.append(form);
  return box;
}

function postRow(post, photoUrl) {
  const row = document.createElement('li');
  const when = new Date(post.created_at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
  row.append(element('small', `${post.profiles?.nickname || '익명'} · ${when}`));
  row.append(post.user_id === me.id ? button('삭제', () => remove('posts', post.id, post.photo_path)) : element('span', ''));
  if (post.detail) row.append(element('b', post.detail));
  if (post.memo) row.append(element('p', post.memo));
  if (photoUrl) {
    const image = document.createElement('img');
    image.src = photoUrl;
    image.alt = '운동 사진';
    row.append(image);
  }
  row.append(commentBox(post));
  return row;
}

async function refresh() {
  const id = ++loadId;
  $('authBox').hidden = !!me;
  $('memberBox').hidden = !me;
  if (!me) { $('posts').replaceChildren(); showBest([]); return; }
  if (!$('nick').value) {
    const { data } = await db.from('profiles').select('nickname').eq('id', me.id).maybeSingle();
    if (data && !$('nick').value) $('nick').value = data.nickname;
  }
  const { data: posts, error } = await db.from('posts')
    .select('*, profiles(nickname), comments(*, profiles(nickname))')
    .order('created_at', { ascending: false }).limit(20);
  if (id !== loadId || !me) return;
  if (error) return say2('feedMsg', explain(error));
  const paths = posts.map((p) => p.photo_path).filter(Boolean);
  const urls = new Map();
  if (paths.length) {
    const { data } = await db.storage.from('photos').createSignedUrls(paths, 3600);
    data?.forEach((item) => urls.set(item.path, item.signedUrl));
    if (id !== loadId || !me) return;
  }
  const liked = await loadLikes(posts);
  if (id !== loadId || !me) return;
  likes = liked.likes;
  showBest(liked.best);
  say2('feedMsg', posts.length ? '' : '아직 기록이 없어요. 첫 기록을 남겨 보세요.');
  $('posts').replaceChildren(...posts.map((p) => postRow(p, urls.get(p.photo_path))));
}

async function open() {
  say2('authMsg', '');
  try { await connect(); } catch { return say2('authMsg', '서버에 연결하지 못했어요. 인터넷을 확인해 주세요.'); }
  if (me) refresh();
}

/* ----- 동작 ----- */
async function authenticate(signUp) {
  if (!$('authForm').reportValidity()) return;
  const email = $('email').value.trim();
  const password = $('password').value;
  say2('authMsg', '확인 중…');
  try { await connect(); } catch { return say2('authMsg', '서버에 연결하지 못했어요. 인터넷을 확인해 주세요.'); }
  const { data, error } = signUp
    ? await db.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } })
    : await db.auth.signInWithPassword({ email, password });
  if (error) return say2('authMsg', explain(error));
  $('password').value = '';
  say2('authMsg', signUp && !data.session ? '확인 메일을 보냈어요. 메일의 링크를 누른 뒤 로그인해 주세요. 이미 가입했다면 그냥 로그인해 주세요.' : '');
}
$('authForm').addEventListener('submit', (event) => { event.preventDefault(); authenticate(false); });
$('signUp').addEventListener('click', () => authenticate(true));
$('logout').addEventListener('click', async () => {
  $('nick').value = '';
  store.set('nick', '');
  await db.auth.signOut();
});

$('postForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const detail = $('detail').value.trim();
  const memo = $('memo').value.trim();
  if (!detail && !memo && !photo) { $('memo').focus(); return; }
  const send = event.target.querySelector('[type="submit"]');
  if (send.disabled) return;
  send.disabled = true;
  say2('postMsg', '올리는 중…');
  let path = null;
  try {
    await saveProfile();
    if (photo) {
      const blob = await (await fetch(photo)).blob();
      const name = `${me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
      const { error } = await db.storage.from('photos').upload(name, blob, { contentType: 'image/jpeg' });
      if (error) throw error;
      path = name;
    }
    const { error } = await db.from('posts').insert({ detail, memo, photo_path: path });
    if (error) throw error;
    resetDetail();
    $('memo').value = '';
    setPhoto('');
    say2('postMsg', '');
    await refresh();
  } catch (error) {
    if (path) await db.storage.from('photos').remove([path]);
    say2('postMsg', explain(error));
  }
  send.disabled = false;
});

$('nick').value = store.get('nick') || '';
document.addEventListener('community-open', open);
// 가입 확인 링크로 돌아온 경우 바로 로그인 처리한다
if (location.hash.includes('access_token') || location.search.includes('code=')) connect().catch(() => {});
