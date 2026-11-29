import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient } from './client'
import { toNavigableMenus } from '../navigation/menuRoutes'
import { useCurrentSpaceId } from '../../features/spaces/SpaceContext'
import {
  completeSchedule,
  createSchedule,
  getSchedule,
  listSchedulePlaces,
  listSchedules,
} from './schedules'
import { toScheduleDetailView, toScheduleView } from './scheduleAdapter'
import {
  addSchedulePlace,
  removeSchedulePlace,
  previewPlaceOptimization,
  reorderSchedulePlaces,
  searchPlaces,
  updateSchedulePlace,
} from './places'
import {
  addTimelineItem,
  deleteDiaryEntry,
  deleteDiaryPhoto,
  listDiaryEntries,
  deleteTimelineItem,
  listDiaryPhotos,
  listDiaryTimeline,
  listSpaceDiaries,
  uploadDiaryPhotos,
  upsertDiaryEntry,
} from './diaries'
import { toRecordPage, toRecordView } from './diaryAdapter'

async function fetchMenus() {
  const { data } = await apiClient.get('/menus', {
    params: { scope: 'app' },
  })

  if (!Array.isArray(data?.menus)) {
    throw new Error('메뉴 응답 형식이 올바르지 않습니다.')
  }

  // 서버가 준 path를 그대로 쓰지 않고 화면이 있는 메뉴만 남긴다. 이유는 menuRoutes.js 참고.
  const navigableMenus = toNavigableMenus(data.menus)
  if (navigableMenus.length === 0) {
    throw new Error('표시할 수 있는 메뉴가 없습니다.')
  }

  return navigableMenus
}

export function useMenus() {
  return useQuery({
    queryKey: ['menus', 'app'],
    queryFn: fetchMenus,
  })
}

/**
 * 일정 API에 쓸 공간 UUID.
 *
 * 현재 선택한 공간을 사용한다. 처음에는 계정의 기본 공간을 연다.
 *
 * @returns {string|null} 공간 공개 UUID
 */

/**
 * 기간별 일정 목록.
 *
 * @param {object} [options]
 * @param {string} [options.from] 조회 시작일 `YYYY-MM-DD`. 생략하면 서버가 이번 달로 잡는다
 * @param {string} [options.to] 조회 종료일 `YYYY-MM-DD`
 * @param {boolean} [options.includePlaces] 장소까지 함께 받을지. 지도나 장소 이름을
 *   보여주는 화면만 켠다. 캘린더처럼 개수만 쓰는 화면은 끄는 편이 응답이 가볍다
 */
/**
 * 여러 달의 일정을 달마다 따로 조회한다. 앱 useMonthlySchedules와 같은 규칙이다.
 *
 * @param {string[]} months 'YYYY-MM' 목록. 캘린더는 앞달·이번 달·다음 달을 넘긴다
 * @returns {{data: object[], stamp: string, isLoading: boolean, isError: boolean, refetch: () => Promise<unknown>}}
 *   data는 받은 일정 전부(여러 달에 걸친 하루는 한 번만), isLoading은 가운데(이번 달)를 받는 중인지
 *
 * 보이는 달만 조회하면 달을 넘길 때마다 그 달을 새로 받는 동안 달력이 비었다가 채워졌다.
 * 앞뒤 달을 미리 받아 두면 넘긴 달은 이미 캐시에 있어 바로 보이고, 바깥 달 하나만 뒤에서 받는다.
 */
export function useMonthlySchedules(months) {
  const spaceId = useCurrentSpaceId()
  const results = useQueries({
    queries: months.map((month) => {
      const [year, monthNumber] = month.split('-').map(Number)
      const from = `${month}-01`
      const to = `${month}-${String(new Date(year, monthNumber, 0).getDate()).padStart(2, '0')}`
      return {
        // useSchedules와 같은 키 모양이라 같은 범위를 쓰는 다른 화면과 캐시를 나눠 쓴다.
        queryKey: ['schedules', spaceId, from, to, false],
        queryFn: async () => (await listSchedules({ spaceId, from, to, includePlaces: false })).map(toScheduleView),
        enabled: Boolean(spaceId),
      }
    }),
  })
  const byId = new Map()
  for (const result of results) for (const item of result.data ?? []) byId.set(item.id, item)
  const center = results[Math.floor(results.length / 2)]
  return {
    data: [...byId.values()],
    stamp: results.map((result) => result.dataUpdatedAt).join(','),
    isLoading: Boolean(center?.isLoading),
    isError: results.some((result) => result.isError),
    refetch: () => Promise.all(results.map((result) => result.refetch())),
  }
}

export function useSchedules({ from, to, includePlaces = false } = {}) {
  const spaceId = useCurrentSpaceId()

  return useQuery({
    // 기간과 include 여부가 다르면 다른 응답이므로 키에 모두 넣는다. 빠뜨리면 캘린더가
    // 홈이 받아온 하루치 캐시를 그대로 그린다.
    queryKey: ['schedules', spaceId, from ?? null, to ?? null, includePlaces],
    queryFn: async () => {
      const items = await listSchedules({ spaceId, from, to, includePlaces })
      return items.map(toScheduleView)
    },
    enabled: Boolean(spaceId),
  })
}

/**
 * 일정 상세. 장소까지 함께 채워서 돌려준다.
 *
 * @param {number|string} id 일정 id
 */
export function useSchedule(id) {
  return useQuery({
    queryKey: ['schedules', 'detail', id],
    queryFn: async () => {
      // 상세는 include를 받지 않아 장소를 따로 부른다. 둘 다 같은 일정을 보는 요청이라
      // 순서에 의존하지 않고 동시에 보낸다.
      const [schedule, places] = await Promise.all([getSchedule(id), listSchedulePlaces(id)])
      return toScheduleDetailView(schedule, places)
    },
    enabled: Boolean(id),
  })
}

/**
 * 일정 생성.
 *
 * 성공하면 목록 캐시를 무효화해 캘린더·홈·일정 목록이 새 일정을 바로 반영하게 한다.
 */
export function useCreateSchedule() {
  const spaceId = useCurrentSpaceId()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ spaceId: targetSpaceId = spaceId, title, description, startAt, endAt }) =>
      createSchedule({ spaceId: targetSpaceId, title, description, startAt, endAt }),
    onSuccess: () => {
      // 기간·include 조합마다 키가 달라서 개별로 지우기 어렵다. 접두사로 한 번에 무효화한다.
      queryClient.invalidateQueries({ queryKey: ['schedules'] })
    },
  })
}

/**
 * 장소 검색.
 *
 * @param {string} query 검색어. 비어 있으면 조회하지 않는다
 */
export function usePlaceSearch(query) {
  return useQuery({
    queryKey: ['places', 'search', query],
    queryFn: () => searchPlaces(query),
    // 글자를 지웠을 때 이전 결과가 남지 않도록 빈 검색어에서는 아예 끈다.
    enabled: query.trim().length > 0,
  })
}

/**
 * 일정에 장소를 추가하거나 뺀다.
 *
 * 성공하면 상세와 목록 캐시를 모두 무효화한다. 장소가 바뀌면 상세의 장소 목록뿐
 * 아니라 홈 지도와 일정 목록의 장소 요약도 함께 달라지기 때문이다.
 *
 * @param {number|string} scheduleId 대상 일정 id
 */
export function useSchedulePlaceMutations(scheduleId) {
  const queryClient = useQueryClient()

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['schedules'] })
  }

  const add = useMutation({
    mutationFn: ({ place, memo }) => addSchedulePlace({ scheduleId, place, memo }),
    onSuccess: invalidate,
  })

  const remove = useMutation({
    mutationFn: (schedulePlaceId) => removeSchedulePlace({ scheduleId, schedulePlaceId }),
    onSuccess: invalidate,
  })

  // 당일 화면에서 "여기 다녀왔어요"를 누를 때 쓴다. 방문 여부가 바뀌면 다음 장소와
  // 진행률이 함께 달라지므로 같은 캐시를 무효화한다.
  const toggleVisited = useMutation({
    mutationFn: ({ schedulePlaceId, visited }) =>
      updateSchedulePlace({ scheduleId, schedulePlaceId, changes: { visited } }),
    onSuccess: invalidate,
  })

  // 예정시각·메모 저장. 보낸 필드만 바뀌므로 null을 넣으면 지워진다(API_SPEC 6.5절).
  const updateNote = useMutation({
    mutationFn: ({ schedulePlaceId, changes }) =>
      updateSchedulePlace({ scheduleId, schedulePlaceId, changes }),
    onSuccess: invalidate,
  })

  // 순서는 전체 목록을 한 번에 보낸다. 화면이 위·아래로 한 칸씩 옮기더라도 서버에는
  // 바뀐 전체 배열이 간다 (API_SPEC 6.4절).
  const reorder = useMutation({
    mutationFn: (schedulePlaceIds) => reorderSchedulePlaces({ scheduleId, schedulePlaceIds }),
    onSuccess: invalidate,
  })

  // 제안만 받아온다. 일정은 바뀌지 않으므로 목록을 다시 읽을 이유가 없다 —
  // onSuccess에 invalidate를 두지 않는 이유다.
  const optimize = useMutation({
    mutationFn: () => previewPlaceOptimization({ scheduleId }),
  })

  return { add, remove, toggleVisited, updateNote, reorder, optimize }
}

/**
 * 하루 완료 처리.
 *
 * 완료하면 계획에서 기억으로 넘어간다. 일정 탭에서 빠지고 기록 탭에 오르며, 상세 화면의
 * 구성도 사진과 일기 중심으로 바뀐다.
 *
 * @param {number|string} scheduleId 일정 id
 */
export function useCompleteSchedule(scheduleId) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => completeSchedule(scheduleId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['schedules'] })
      queryClient.invalidateQueries({ queryKey: ['diaries'] })
    },
  })
}

/**
 * 기록 탭 목록. 아래로 내려가며 이어 받는다.
 *
 * @param {object} [options]
 * @param {boolean} [options.includePending] 아직 기록이 없는 지난 하루도 포함할지
 *
 * 기간으로 자르는 일정 목록과 달리 개수가 계속 늘어나므로 커서 방식을 쓴다. 커서 값은
 * 서버가 준 것을 그대로 돌려주며, 화면은 내용을 해석하지 않는다.
 */
export function useDiaryFeed({ includePending = false } = {}) {
  const spaceId = useCurrentSpaceId()

  return useInfiniteQuery({
    queryKey: ['diaries', spaceId, includePending],
    queryFn: async ({ pageParam }) => {
      const page = await listSpaceDiaries({ spaceId, cursor: pageParam, includePending })
      return toRecordPage(page)
    },
    // 첫 페이지는 커서 없이 부른다.
    initialPageParam: undefined,
    // null이면 마지막 페이지다. undefined를 돌려줘야 react-query가 더 안 부른다.
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Boolean(spaceId),
  })
}

/**
 * 1년 전 오늘 남긴 하루. 없으면 null이다.
 *
 * 작년 같은 달의 기록만 받아(서버의 연·월 필터) 날짜가 같은 하루를 고른다. 같은 날 여러
 * 개면 목록 순서(늦게 끝난 하루 먼저)대로 첫 번째다. 기록 화면 맨 위 회상 카드에 쓴다.
 * 모바일 useOnThisDay와 같은 규칙이다.
 */
export function useOnThisDay() {
  const spaceId = useCurrentSpaceId()
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date())
  const year = Number(today.slice(0, 4)) - 1
  const month = Number(today.slice(5, 7))
  const target = `${year}${today.slice(4)}`

  return useQuery({
    queryKey: ['diaries', spaceId, 'on-this-day', target],
    queryFn: async () => {
      const page = await listSpaceDiaries({ spaceId, year, month })
      return page.items.map(toRecordView).find((record) => record.dateKey === target) ?? null
    },
    enabled: Boolean(spaceId),
  })
}

/**
 * 한 하루의 일기(작성자별 본문 + 공용 사진)를 읽고 쓴다.
 *
 * @param {number|string} scheduleId 일정 id
 *
 * 본문과 사진을 한 훅에서 다루는 이유: 화면에서 둘은 "오늘을 남기기"라는 하나의 행동이고,
 * 어느 쪽이 바뀌어도 기록 목록의 카드(대표 사진·발췌·기록 여부)가 함께 달라진다.
 */
export function useDiary(scheduleId) {
  const queryClient = useQueryClient()

  const entries = useQuery({
    queryKey: ['diary', scheduleId, 'entries'],
    queryFn: () => listDiaryEntries(scheduleId),
    enabled: Boolean(scheduleId),
  })

  const photos = useQuery({
    queryKey: ['diary', scheduleId, 'photos'],
    queryFn: () => listDiaryPhotos(scheduleId),
    enabled: Boolean(scheduleId),
  })

  const timeline = useQuery({
    queryKey: ['diary', scheduleId, 'timeline'],
    queryFn: () => listDiaryTimeline(scheduleId),
    enabled: Boolean(scheduleId),
  })

  // 일기가 바뀌면 이 하루의 상세뿐 아니라 일정 목록의 요약과 기록 탭 카드도 달라진다.
  // 세 갈래를 모두 무효화해야 화면 사이에서 값이 어긋나지 않는다.
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['diary', scheduleId] })
    queryClient.invalidateQueries({ queryKey: ['schedules'] })
    queryClient.invalidateQueries({ queryKey: ['diaries'] })
  }

  const saveEntry = useMutation({
    mutationFn: ({ content, mood }) => upsertDiaryEntry({ scheduleId, content, mood }),
    onSuccess: invalidate,
  })

  const removeEntry = useMutation({
    mutationFn: () => deleteDiaryEntry(scheduleId),
    onSuccess: invalidate,
  })

  const addPhotos = useMutation({
    mutationFn: (files) => uploadDiaryPhotos({ scheduleId, files }),
    onSuccess: invalidate,
  })

  const removePhoto = useMutation({
    mutationFn: (photoId) => deleteDiaryPhoto(photoId),
    onSuccess: invalidate,
  })

  const addTimeline = useMutation({
    mutationFn: (item) => addTimelineItem({ scheduleId, ...item }),
    onSuccess: invalidate,
  })

  const removeTimeline = useMutation({
    mutationFn: (itemId) => deleteTimelineItem(itemId),
    onSuccess: invalidate,
  })

  return {
    entries,
    photos,
    timeline,
    saveEntry,
    removeEntry,
    addPhotos,
    removePhoto,
    addTimeline,
    removeTimeline,
  }
}
