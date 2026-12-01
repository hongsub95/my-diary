// 기록 탭(2026-11-29 리디자인 "일기 탭")을 실제 Expo 화면으로 확인한다.
// API·SecureStore는 가짜로 바꿔 끼우므로 실제 서버에는 아무것도 쓰지 않는다.
// Expo 웹 개발 서버가 떠 있어야 한다 (기본 8081, RECORDS_UI_ORIGIN으로 바꿀 수 있다).
//
// 확인하는 것
// 1. 제목은 큰 "기록" 하나이고, 예전의 아이콘 칸·설명 줄과 아이콘 자리표시가 없다
// 2. 남기기 전 하루가 맨 위 카드로 뜨고 앨범에는 섞이지 않는다
// 3. 1년 전 오늘 카드가 작년 같은 날 기록으로 뜬다
// 4. 달마다 제목이 붙고, 가장 최근 하루는 큰 카드, 나머지는 두 칸 앨범이다
// 5. 사진 없는 하루는 그날의 한 줄(없으면 흐름 수)을 크게 쓴 포스터다
// 6. 찾기 버튼은 모아보기를 "기록" 쪽을 고른 채로 연다
// 7. 1년 전 오늘 카드의 [다시 가기]: 지난 날짜는 막고, 고른 날에 원래 시각·길이로 복제한 뒤 새 하루로 간다
const assert = require('node:assert/strict');
const path = require('node:path');
const { mkdir } = require('node:fs/promises');
const { chromium, expect } = require('../../frontend/node_modules/@playwright/test');

const origin = process.env.RECORDS_UI_ORIGIN || 'http://localhost:8081';
const artifacts = path.resolve(process.env.RECORDS_UI_ARTIFACTS || path.join(__dirname, '../dist-records-check/screenshots'));
const space = { id: '33333333-3333-4333-8333-333333333333', name: '우리의 공간', type: 'shared', my_role: 'owner', member_count: 2, is_default: true, join_code: 'K7M2QX9P' };
// 표지 사진 대신 쓰는 그림(하늘과 땅이 나뉜 장면). 사진 위 글자가 읽히는지 볼 수 있게 밝은 하늘을 넣는다.
const scene = (sky, ground) => `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="200" fill="${sky}"/><rect y="200" width="400" height="200" fill="${ground}"/></svg>`;
const SCENES = { 502: scene('#F6C9A0', '#3E3442'), 504: scene('#F8D3A6', '#55708C'), 401: scene('#DCE7D8', '#7C9D69') };
const item = (id, day, title, phase, { photo = 0, timeline = 0, excerpt = null, authors = [] } = {}) => ({
  schedule_id: id, title, start_at: `${day}T03:00:00Z`, end_at: `${day}T09:00:00Z`, sorted_at: `${day}T09:00:00Z`,
  completed_at: phase === 'recorded' ? `${day}T09:00:00Z` : null, experience_phase: phase, place_count: 2,
  authors: authors.map((nickname, i) => ({ id: i + 1, nickname })),
  record_summary: {
    has_content: Boolean(photo || timeline || excerpt), has_diary_text: Boolean(excerpt), photo_count: photo, timeline_count: timeline,
    cover_thumbnail_url: photo ? `${origin}/cover-${id}.svg` : null, diary_excerpt: excerpt,
  },
});
const feed = [
  item(501, '2026-12-13', '연남에서 보낸 하루', 'record_pending'),
  item(502, '2026-12-10', '을지로 노포 투어', 'recorded', { photo: 8, authors: ['민지', '하루'], excerpt: '골목마다 불빛이 따뜻했다.' }),
  item(503, '2026-12-05', '북촌 산책', 'recorded', { excerpt: '비가 와서 계획보다 오래 앉아 있었다.', authors: ['하루'] }),
  item(504, '2026-11-28', '망원 한강 피크닉', 'recorded', { photo: 5 }),
  item(505, '2026-11-20', '퇴근 후 서촌', 'recorded', { timeline: 2 }),
];
const lastYear = [item(401, '2025-12-14', '망원에서 보낸 하루', 'recorded', { photo: 3 })];
// 복제로 생긴 새 하루. 원본(12:00~18:00 KST)과 같은 시각으로 2026-12-20에 잡힌다.
const created = {
  id: 900, space_id: space.id, space_name: space.name, title: '망원에서 보낸 하루', description: null,
  start_at: '2026-12-20T03:00:00Z', end_at: '2026-12-20T09:00:00Z', status: 'planned', completed_at: null,
  created_by: { id: 1, nickname: '하루' }, place_count: 0, has_diary: false, experience_phase: 'upcoming',
  record_summary: { has_content: false, has_diary_text: false, photo_count: 0, timeline_count: 0, cover_thumbnail_url: null, diary_excerpt: null },
  places: [],
};

(async () => {
  await mkdir(artifacts, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.RECORDS_UI_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Seoul', hasTouch: true });
    // 다른 확인 스크립트와 같은 방법으로 SecureStore를 가짜로 바꿔 로그인 상태를 만든다.
    await context.addInitScript(() => {
      let define;
      Object.defineProperty(window, '__d', {
        configurable: true,
        get: () => define,
        set: original => {
          define = (factory, id, dependencies, name, ...rest) => {
            if (name?.includes('ExpoSecureStore.web')) {
              factory = (_g, _r, _d, _a, module) => {
                module.exports = { __esModule: true, default: {
                  getValueWithKeyAsync: async key => key.includes('refresh') ? 'test-refresh' : 'test-access',
                  setValueWithKeyAsync: async () => {}, deleteValueWithKeyAsync: async () => {},
                } };
              };
            }
            return original(factory, id, dependencies, name, ...rest);
          };
        },
      });
    });
    await context.route('**/cover-*.svg', route => {
      const id = route.request().url().match(/cover-(\d+)\.svg/)[1];
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SCENES[id] });
    });
    const feedRequests = [];
    const duplicateRequests = [];
    await context.route('**/api/v1/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const routePath = url.pathname.replace('/api/v1', '');
      const headers = { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'content-type,authorization', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS' };
      const status = request.method() === 'OPTIONS' ? 204 : 200;
      let data = { items: [], next_cursor: null };
      if (request.method() !== 'OPTIONS') {
        if (routePath === '/auth/me') data = { id: 1, nickname: '하루', email: 'ui@example.com', default_space_id: space.id, theme_key: 'rose', seasonal_background_enabled: false, seasonal_background_time: 'auto', created_at: '2026-08-01T00:00:00Z' };
        else if (routePath === '/spaces') data = { spaces: [space] };
        else if (routePath === '/menus') data = { menus: ['home', 'calendar', 'schedules', 'records', 'more'].map((code, i) => ({ code, name: ['홈', '캘린더', '일정', '기록', '더보기'][i], icon: code, children: [] })) };
        else if (/\/spaces\/[^/]+\/diaries$/.test(routePath)) {
          feedRequests.push(Object.fromEntries(url.searchParams));
          data = { items: url.searchParams.get('year') ? lastYear : feed, next_cursor: null };
        }
        else if (/\/schedules\/collection$/.test(routePath)) data = { items: [], next_cursor: null };
        else if (routePath === '/schedules/401/duplicate') { duplicateRequests.push(JSON.parse(request.postData())); data = created; }
        else if (routePath === '/schedules/900') data = created;
        else if (/^\/schedules\/\d+\/diary\/photos$/.test(routePath)) data = { photos: [] };
        else if (routePath === '/schedules/502') data = { ...created, id: 502, title: '을지로 노포 투어', start_at: '2026-12-10T03:00:00Z', end_at: '2026-12-10T09:00:00Z', status: 'completed', completed_at: '2026-12-10T09:00:00Z', experience_phase: 'recorded' };
        else if (routePath.startsWith('/spaces/')) data = space;
      }
      await route.fulfill({ status, headers, contentType: 'application/json', body: status === 204 ? undefined : JSON.stringify(data) });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // 개발 경고 중 실제 문제를 뜻하는 것(버튼 중첩, 빈 조회 결과)은 실패로 본다.
    page.on('console', message => { if (/Affected query key|cannot contain a nested/.test(message.text())) errors.push(message.text().slice(0, 200)); });
    await page.clock.install({ time: new Date('2026-12-14T03:00:00Z') });

    await page.goto(origin + '/records');
    await expect(page.getByRole('heading', { name: '기록', exact: true })).toBeVisible({ timeout: 60000 });
    await expect(page.getByText('사진과 한 문장으로 쌓인 하루.')).toHaveCount(0);
    await expect(page.getByText('한 문장으로 남긴 하루')).toHaveCount(0);

    // 2. 남기기 전 하루는 맨 위 카드에만
    await expect(page.getByText(/^남기기 전 · 2026년 12월 13일/)).toBeVisible();
    await expect(page.getByRole('button', { name: '연남에서 보낸 하루 남기기' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^연남에서 보낸 하루, / })).toHaveCount(0);
    assert.ok(feedRequests.some(params => params.include_pending === 'true'), 'feed asks for pending days too');

    // 3. 1년 전 오늘
    await expect(page.getByText('1년 전 오늘 · 2025.12.14')).toBeVisible();
    assert.ok(feedRequests.some(params => params.year === '2025' && params.month === '12'), 'on-this-day asks last year same month');

    // 4. 달 제목과 큰 카드·두 칸 앨범
    await expect(page.getByRole('heading', { name: '12월', exact: true })).toBeVisible();
    const featured = await page.getByRole('button', { name: /^을지로 노포 투어, / }).boundingBox();
    const tile = await page.getByRole('button', { name: /^북촌 산책, / }).boundingBox();
    assert.ok(featured.width > 300, `큰 카드 폭 ${featured.width}`);
    assert.ok(tile.width < 200, `앨범 칸 폭 ${tile.width}`);
    await page.screenshot({ path: path.join(artifacts, 'records-top.png') });

    // 5. 사진 없는 하루의 글자 포스터
    await expect(page.getByText('비가 와서 계획보다 오래 앉아 있었다.')).toBeVisible();
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(400);
    await expect(page.getByRole('heading', { name: '11월', exact: true })).toBeVisible();
    await expect(page.getByText('흐름 2개로 남긴 하루')).toBeVisible();
    await page.screenshot({ path: path.join(artifacts, 'records-album.png') });
    console.log('Records: pending card on top, on-this-day, month chapters, featured + 2-column album, text posters.');

    // 6. 찾기 → 모아보기(기록)
    await page.mouse.wheel(0, -2000);
    await page.getByRole('button', { name: '지난 하루 찾기' }).click();
    // 기록 쪽에서만 검색창 안내가 '일기 내용'까지 말한다.
    await expect(page.getByPlaceholder('제목, 장소, 일기 내용 검색')).toBeVisible({ timeout: 30000 });
    console.log('Search: opens the collection with records selected.');

    // 7. 다시 가기
    await page.goto(origin + '/records');
    await page.getByRole('button', { name: '망원에서 보낸 하루, 같은 코스로 다시 가기' }).click();
    await expect(page.getByText('언제 다시 갈까요?')).toBeVisible();
    await page.getByRole('button', { name: /^2026년 12월 13일/ }).click();
    await expect(page.getByText('다시 갈 날은 오늘이나 그 뒤로 골라 주세요.')).toBeVisible();
    assert.equal(duplicateRequests.length, 0, 'past day is not duplicated');
    await page.getByRole('button', { name: '망원에서 보낸 하루, 같은 코스로 다시 가기' }).click();
    await page.getByRole('button', { name: /^2026년 12월 20일/ }).click();
    await expect(page.getByText('같은 코스로 새 하루를 만들었어요.')).toBeVisible({ timeout: 30000 });
    assert.deepEqual(duplicateRequests, [{ start_at: '2026-12-20T03:00:00.000Z', end_at: '2026-12-20T09:00:00.000Z' }]);
    await page.screenshot({ path: path.join(artifacts, 'repeat-created.png') });
    // 새로 만든(다가오는) 하루에는 다시 가기가 없다.
    await expect(page.getByRole('button', { name: /같은 코스로 다시 가기$/ })).toHaveCount(0);
    // 지난 하루 상세에는 제목 아래에 있다.
    await page.goto(origin + '/schedules/502');
    await expect(page.getByRole('button', { name: '을지로 노포 투어, 같은 코스로 다시 가기' })).toBeVisible({ timeout: 30000 });
    await page.screenshot({ path: path.join(artifacts, 'repeat-detail.png') });
    console.log('Repeat: past day blocked, same time on the picked day, lands on the new day; detail shows it only for past days.');

    assert.deepEqual(errors, []);
    console.log(`screenshots: ${artifacts}`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
