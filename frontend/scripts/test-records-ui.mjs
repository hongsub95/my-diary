// 웹 기록 화면(2026-11-29 리디자인 "일기 탭")을 확인한다. API는 가짜로 바꿔 끼운다.
// 실행: 개발 서버를 띄운 뒤(npx vite --port 5190 --strictPort) node scripts/test-records-ui.mjs
//
// 확인하는 것 (모바일 scripts/check-records-ui.cjs와 같은 항목)
// 1. 제목은 큰 "기록" 하나이고, 예전의 영문 머리말·설명 줄과 아이콘 자리표시가 없다
// 2. 남기기 전 하루가 맨 위 카드로 뜨고 앨범에는 섞이지 않는다
// 3. 1년 전 오늘 카드가 작년 같은 날 기록으로 뜬다
// 4. 달마다 제목이 붙고, 가장 최근 하루는 큰 카드, 나머지는 두 칸 앨범이다
// 5. 사진 없는 하루는 그날의 한 줄(없으면 흐름 수)을 크게 쓴 포스터다
// 6. 찾기 버튼은 모아보기를 "기록" 쪽을 고른 채로 연다
// 7. 1년 전 오늘 카드의 [다시 가기]: 지난 날짜는 고를 수 없고, 고른 날에 원래 시각·길이로 복제한 뒤
//    새 하루로 가서 안내를 띄운다. 지난 하루 상세에도 같은 버튼이 있고, 다가오는 하루에는 없다
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { chromium, expect } from '@playwright/test'

const origin = process.env.RECORDS_UI_ORIGIN ?? 'http://127.0.0.1:5190'
const artifacts = path.resolve(process.env.RECORDS_UI_ARTIFACTS ?? 'test-results/records')
const space = { id: '11111111-1111-4111-8111-111111111111', name: '우리의 공간', type: 'shared', my_role: 'owner', member_count: 2, is_default: true }
const scene = (sky, ground) => `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="200" fill="${sky}"/><rect y="200" width="400" height="200" fill="${ground}"/></svg>`
const SCENES = { 502: scene('#F6C9A0', '#3E3442'), 504: scene('#F8D3A6', '#55708C'), 401: scene('#DCE7D8', '#7C9D69') }
const item = (id, day, title, phase, { photo = 0, timeline = 0, excerpt = null, authors = [] } = {}) => ({
  schedule_id: id, title, start_at: `${day}T03:00:00Z`, end_at: `${day}T09:00:00Z`, sorted_at: `${day}T09:00:00Z`,
  completed_at: phase === 'recorded' ? `${day}T09:00:00Z` : null, experience_phase: phase, place_count: 2,
  authors: authors.map((nickname, i) => ({ id: i + 1, nickname })),
  record_summary: {
    has_content: Boolean(photo || timeline || excerpt), has_diary_text: Boolean(excerpt), photo_count: photo, timeline_count: timeline,
    cover_thumbnail_url: photo ? `${origin}/cover-${id}.svg` : null, diary_excerpt: excerpt,
  },
})
const feed = [
  item(501, '2026-12-13', '연남에서 보낸 하루', 'record_pending'),
  item(502, '2026-12-10', '을지로 노포 투어', 'recorded', { photo: 8, authors: ['민지', '하루'], excerpt: '골목마다 불빛이 따뜻했다.' }),
  item(503, '2026-12-05', '북촌 산책', 'recorded', { excerpt: '비가 와서 계획보다 오래 앉아 있었다.', authors: ['하루'] }),
  item(504, '2026-11-28', '망원 한강 피크닉', 'recorded', { photo: 5 }),
  item(505, '2026-11-20', '퇴근 후 서촌', 'recorded', { timeline: 2 }),
]
const lastYear = [item(401, '2025-12-14', '망원에서 보낸 하루', 'recorded', { photo: 3 })]
// 복제로 생긴 새 하루. 원본(12:00~18:00 KST)과 같은 시각으로 2026-12-20에 잡힌다.
const summary = { has_content: false, has_diary_text: false, photo_count: 0, timeline_count: 0, cover_thumbnail_url: null, diary_excerpt: null }
const created = {
  id: 900, space_id: space.id, space_name: space.name, title: '망원에서 보낸 하루', description: null,
  start_at: '2026-12-20T03:00:00Z', end_at: '2026-12-20T09:00:00Z', status: 'planned', completed_at: null,
  created_by: { id: 1, nickname: '하루' }, place_count: 0, has_diary: false, experience_phase: 'upcoming', record_summary: summary, places: [],
}
const pastDay = { ...created, id: 502, title: '을지로 노포 투어', start_at: '2026-12-10T03:00:00Z', end_at: '2026-12-10T09:00:00Z', status: 'completed', completed_at: '2026-12-10T09:00:00Z', experience_phase: 'recorded' }

await mkdir(artifacts, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.CAL_UI_BROWSER ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Seoul' })
  const page = await context.newPage()
  const errors = []
  const feedRequests = []
  const duplicateRequests = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: new Date('2026-12-14T03:00:00Z') })
  await page.route('**/cover-*.svg', route => {
    const id = route.request().url().match(/cover-(\d+)\.svg/)[1]
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SCENES[id] })
  })
  await page.route('**/api/v1/**', async route => {
    const req = route.request()
    const routePath = new URL(req.url()).pathname.replace('/api/v1', '')
    const headers = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,authorization', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS' }
    let status = 200
    let data = { items: [], next_cursor: null }
    if (req.method() === 'OPTIONS') status = 204
    // 계절 배경은 꺼 둔다. 달력만 본다.
    else if (routePath === '/auth/me') data = { id: 1, nickname: '하루', email: 'ui@example.com', default_space_id: space.id, theme_key: 'rose', seasonal_background_enabled: false, seasonal_background_time: 'auto', created_at: '2026-08-01T00:00:00Z' }
    else if (routePath === '/spaces') data = { spaces: [space] }
    else if (routePath === `/spaces/${space.id}`) data = space
    else if (routePath === '/menus') data = { menus: ['home', 'calendar', 'schedules', 'records', 'more'].map((code, i) => ({ code, name: ['홈', '캘린더', '일정', '기록', '더보기'][i], icon: code, children: [] })) }
    else if (/^\/schedules\/\d+\/duplicate$/.test(routePath)) { duplicateRequests.push(JSON.parse(req.postData())); data = created }
    else if (routePath === '/schedules/900') data = created
    else if (routePath === '/schedules/502') data = pastDay
    else if (/^\/schedules\/\d+\/diary\/photos$/.test(routePath)) data = { photos: [] }
    else if (/\/spaces\/[^/]+\/diaries$/.test(routePath)) {
      const params = new URL(req.url()).searchParams
      feedRequests.push(Object.fromEntries(params))
      data = { items: params.get('year') ? lastYear : feed, next_cursor: null }
    }
    else if (routePath === '/calendar/holidays') data = { year: 2026, coverage: 'complete', days: [{ date: '2026-12-25', names: ['성탄절'], kind: 'public' }], months: [] }
    await route.fulfill({ status, headers, ...(status === 204 ? {} : { contentType: 'application/json', body: JSON.stringify(data) }) })
  })

  await page.goto(origin + '/records')
  await expect(page.getByRole('heading', { name: '기록', exact: true })).toBeVisible({ timeout: 30000 })
  await expect(page.getByText('MY DAYBOOK')).toHaveCount(0)
  await expect(page.getByText('우리가 보낸 하루들')).toHaveCount(0)

  await expect(page.getByText(/^남기기 전 · 2026년 12월 13일/)).toBeVisible()
  await expect(page.getByRole('button', { name: '연남에서 보낸 하루 남기기' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^연남에서 보낸 하루, / })).toHaveCount(0)
  assert.ok(feedRequests.some(params => params.include_pending === 'true'), 'feed asks for pending days too')

  await expect(page.getByText('1년 전 오늘 · 2025.12.14')).toBeVisible()
  assert.ok(feedRequests.some(params => params.year === '2025' && params.month === '12'), 'on-this-day asks last year same month')

  await expect(page.getByRole('heading', { name: '12월', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '11월', exact: true })).toBeVisible()
  const featured = await page.getByRole('button', { name: /^을지로 노포 투어, / }).boundingBox()
  const tile = await page.getByRole('button', { name: /^북촌 산책, / }).boundingBox()
  assert.ok(featured.width > 300, `큰 카드 폭 ${featured.width}`)
  assert.ok(tile.width < 200, `앨범 칸 폭 ${tile.width}`)
  await expect(page.getByText('비가 와서 계획보다 오래 앉아 있었다.')).toBeVisible()
  await expect(page.getByText('흐름 2개로 남긴 하루')).toBeVisible()
  await page.screenshot({ path: path.join(artifacts, 'records-top.png') })
  await page.getByRole('heading', { name: '11월', exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(artifacts, 'records-album.png') })
  console.log('Records: pending card on top, on-this-day, month chapters, featured + 2-column album, text posters.')

  await page.getByRole('button', { name: '지난 하루 찾기' }).click()
  await expect(page.getByRole('tab', { name: '기록' })).toHaveAttribute('aria-selected', 'true')
  console.log('Search: opens the collection with records selected.')

  // 7. 다시 가기
  await page.goto(origin + '/records')
  await page.getByRole('button', { name: '망원에서 보낸 하루, 같은 코스로 다시 가기' }).click()
  const sheet = page.getByRole('dialog', { name: '언제 다시 갈까요? 고르기' })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^2026년 12월 13일/ })).toBeDisabled()
  await sheet.getByRole('button', { name: /^2026년 12월 20일/ }).click()
  await expect(page.getByText('같은 코스로 새 하루를 만들었어요.')).toBeVisible({ timeout: 30000 })
  assert.deepEqual(duplicateRequests, [{ start_at: '2026-12-20T03:00:00.000Z', end_at: '2026-12-20T09:00:00.000Z' }])
  await expect(page.getByRole('button', { name: /같은 코스로 다시 가기$/ })).toHaveCount(0)
  await page.screenshot({ path: path.join(artifacts, 'repeat-created.png') })
  // 지난 하루 상세에서 바로 다시 가기를 누르면 다른 하루 상세로 넘어가도 안내가 뜬다.
  await page.goto(origin + '/schedules/502')
  await page.getByRole('button', { name: '을지로 노포 투어, 같은 코스로 다시 가기' }).click()
  await page.getByRole('dialog', { name: '언제 다시 갈까요? 고르기' }).getByRole('button', { name: /^2026년 12월 20일/ }).click()
  await expect(page.getByText('같은 코스로 새 하루를 만들었어요.')).toBeVisible({ timeout: 30000 })
  await expect(page).toHaveURL(/\/schedules\/900$/)
  // 안내창은 하단 메뉴에 가리지 않는다.
  const toast = await page.locator('.snackbar').boundingBox()
  const nav = await page.locator('.bottom-nav').boundingBox()
  assert.ok(toast.y + toast.height <= nav.y, `안내창 아래 ${toast.y + toast.height} · 메뉴 위 ${nav.y}`)
  await page.screenshot({ path: path.join(artifacts, 'repeat-detail-notice.png') })
  console.log('Repeat: past days disabled, same time on the picked day, notice on the new day (also from a detail page).')

  assert.deepEqual(errors, [])
  await context.close()
  console.log(`screenshots: ${artifacts}`)
} finally {
  await browser.close()
}
