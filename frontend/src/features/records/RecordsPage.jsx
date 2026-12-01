import { Fragment } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from '../../shared/components/Icon'
import { EmptyState } from '../../shared/components/EmptyState'
import searchRaw from '../../assets/icons/search.svg?raw'
import { useDiaryFeed, useOnThisDay } from '../../shared/api/queries'
import { getApiErrorMessage } from '../../shared/api/apiError'
import { Snackbar, useSnackbar } from '../../shared/components/Snackbar'
import { RepeatCourseButton } from '../schedules/RepeatCourseButton'
import { FeaturedRecord, MonthHeading, OnThisDayCard, PendingDayCard, RecordTile } from './RecordAlbum'
import './records.css'

/**
 * 남긴 하루들을 달별 묶음으로 바꾼다.
 *
 * @param {Array} records 최신순 기록(남기기 전 하루는 뺀 것)
 * @returns {Array<{monthKey: string, featured: object|null, tiles: Array}>}
 *
 * 가장 최근 하루는 폭을 꽉 채운 큰 카드로, 나머지는 달마다 두 칸 격자로 둔다. 격자를 달마다
 * 따로 두어 한 줄에 다른 달 하루가 섞이지 않게 한다.
 */
function groupByMonth(records) {
  const months = []
  records.forEach((record, index) => {
    const monthKey = record.dateKey.slice(0, 7)
    let month = months[months.length - 1]
    if (!month || month.monthKey !== monthKey) {
      month = { monthKey, featured: null, tiles: [] }
      months.push(month)
    }
    if (index === 0) month.featured = record
    else month.tiles.push(record)
  })
  return months
}

/**
 * 기록 화면. 남긴 하루를 사진 앨범처럼 달마다 보여 준다(2026-11-29 리디자인 시안의 "일기 탭",
 * 모바일 기록 탭과 같은 구성).
 *
 * 위에서부터 남기기 전 하루(기록으로 이어지게), 1년 전 오늘(있을 때만), 달별 앨범 순이다.
 * 목록은 남기기 전 하루까지 한 번에 받아(include_pending) 화면에서 둘로 나눈다. 따로 부르면
 * 같은 하루가 두 번 내려오고, 남기는 순간 두 목록을 함께 갱신해야 한다.
 */
export default function RecordsPage() {
  const navigate = useNavigate()
  const { data, isPending, isError, error, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useDiaryFeed({ includePending: true })
  const onThisDay = useOnThisDay()
  const feedback = useSnackbar()
  const thisYear = Number(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date()).slice(0, 4))

  // 커서로 이어 받은 페이지들을 한 줄로 편다. 화면은 페이지 경계를 알 필요가 없다.
  const all = data?.pages.flatMap((page) => page.records) ?? []
  const pending = all.filter((record) => record.phase === 'record_pending')
  const kept = all.filter((record) => record.phase !== 'record_pending')
  const months = groupByMonth(kept)
  const openDay = (scheduleId) => navigate(`/schedules/${scheduleId}`)

  return (
    <div className="records-page">
      <header className="records-page__header">
        {/* 탭 제목 하나만 크게 둔다. 예전의 영문 머리말·설명 줄은 화면마다 반복돼 템플릿처럼 보였다. */}
        <h1 className="records-page__title">기록</h1>
        {/* 지난 하루 찾기는 모아보기(검색·기간)로 보낸다. 기록 쪽을 고른 채로 연다. */}
        <button type="button" className="records-page__search" aria-label="지난 하루 찾기" onClick={() => navigate('/more/collection?kind=records')}>
          <Icon raw={searchRaw} size={22} />
        </button>
      </header>

      {isPending && <p className="records-page__status">기록을 불러오고 있어요.</p>}

      {isError && (
        <p className="records-page__status records-page__status--error" role="alert">
          {getApiErrorMessage(error)}
        </p>
      )}

      {pending.length > 0 && (
        <PendingDayCard record={pending[0]} others={pending.length - 1} onOpen={() => openDay(pending[0].scheduleId)} />
      )}

      {onThisDay.data && (
        <OnThisDayCard
          record={onThisDay.data}
          onOpen={() => openDay(onThisDay.data.scheduleId)}
          action={<RepeatCourseButton
            variant="pill"
            source={{ id: onThisDay.data.scheduleId, title: onThisDay.data.title, startAt: onThisDay.data.startAt, endAt: onThisDay.data.endAt }}
            onError={(message) => feedback.showSnackbar(message)}
          />}
        />
      )}

      {!isPending && !isError && kept.length === 0 && pending.length === 0 && (
        <EmptyState
          title="아직 남긴 하루가 없어요"
          description="하루를 보내고 나면 사진 한 장이나 한 줄로 남길 수 있어요."
          actionLabel="다가오는 하루 보기"
          onAction={() => navigate('/schedules')}
        />
      )}

      {months.map((month) => (
        <Fragment key={month.monthKey}>
          <MonthHeading monthKey={month.monthKey} thisYear={thisYear} />
          {month.featured && (
            <div className="records-album-row">
              <FeaturedRecord record={month.featured} onOpen={() => openDay(month.featured.scheduleId)} />
            </div>
          )}
          {month.tiles.length > 0 && (
            <div className="records-album-row records-grid">
              {month.tiles.map((record) => (
                <RecordTile key={record.scheduleId} record={record} onOpen={() => openDay(record.scheduleId)} />
              ))}
            </div>
          )}
        </Fragment>
      ))}

      {hasNextPage && (
        <button
          type="button"
          onClick={() => fetchNextPage()}
          disabled={isFetchingNextPage}
          className="records-page__more"
        >
          {isFetchingNextPage ? '불러오는 중…' : '더 보기'}
        </button>
      )}
      <Snackbar notice={feedback.notice} onDismiss={feedback.dismissSnackbar} />
    </div>
  )
}
