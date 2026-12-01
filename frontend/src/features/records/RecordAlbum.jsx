// 기록 화면의 조각들 (2026-11-29 리디자인 시안 "일기 탭"을 옮긴 것, 모바일 record-album.tsx와 같은 구성).
//
// 원칙: 사진이 주인공이다. 사진이 올 자리에 아이콘 상자를 두지 않고, 사진이 없는 하루는
// 그날의 한 줄을 명조로 크게 쓴 "글자 포스터"로 대신한다. 제목과 한 줄은 명조(--font-memory),
// 날짜와 숫자는 고딕으로 써서 계획 화면과 기억 화면이 글꼴로도 구분되게 한다.

/** 'YYYY-MM-DD' → '11.14' */
export function shortDate(dateKey) {
  return `${Number(dateKey.slice(5, 7))}.${Number(dateKey.slice(8, 10))}`
}

/**
 * 카드 아래 한 줄 정보. 함께 쓴 사람이 있으면 이름을, 없으면 남긴 것의 개수를 보여 준다.
 *
 * @param {object} record 화면용 기록 모델 (diaryAdapter)
 */
function metaLine(record) {
  const parts = [shortDate(record.dateKey)]
  if (record.authorNames.length) parts.push(record.authorNames.join(' · '))
  else if (record.photoCount) parts.push(`사진 ${record.photoCount}장`)
  else if (record.timelineCount) parts.push(`흐름 ${record.timelineCount}개`)
  return parts.join(' · ')
}

/**
 * 사진 없이 남긴 하루의 표지. 그날의 한 줄(없으면 남긴 흐름 수)을 명조로 크게 쓰고 날짜 도장을 찍는다.
 *
 * @param {object} props
 * @param {object} props.record 기록 하나
 * @param {boolean} [props.wide] 맨 위 큰 카드 자리면 true. 글자를 더 크게 쓴다
 */
export function RecordPoster({ record, wide = false }) {
  const line = record.excerpt ?? (record.timelineCount ? `흐름 ${record.timelineCount}개로 남긴 하루` : record.title)
  return (
    <span className={`record-poster${wide ? ' record-poster--wide' : ''}`}>
      <span className="record-poster__line">{line}</span>
      <span className="record-poster__stamp" aria-hidden="true">{shortDate(record.dateKey)}</span>
    </span>
  )
}

/**
 * 앨범 칸 하나(2열 격자). 정사각 표지 아래 명조 제목과 한 줄 정보.
 *
 * @param {object} props
 * @param {object} props.record 기록 하나
 * @param {() => void} props.onOpen 하루 상세로 간다
 */
export function RecordTile({ record, onOpen }) {
  return (
    <button type="button" className="record-tile" aria-label={`${record.title}, ${record.dateLabel}`} onClick={onOpen}>
      {record.coverUrl
        ? <img src={record.coverUrl} alt="" className="record-tile__photo" loading="lazy" />
        : <RecordPoster record={record} />}
      <span className="record-tile__title">{record.title}</span>
      <span className="record-meta">{metaLine(record)}</span>
    </button>
  )
}

/**
 * 가장 최근에 남긴 하루. 폭을 꽉 채우고, 사진이 있으면 사진 위에 제목을 얹는다.
 *
 * @param {object} props
 * @param {object} props.record 기록 하나
 * @param {() => void} props.onOpen 하루 상세로 간다
 */
export function FeaturedRecord({ record, onOpen }) {
  if (!record.coverUrl) {
    return (
      <button type="button" className="record-featured" aria-label={`${record.title}, ${record.dateLabel}`} onClick={onOpen}>
        <RecordPoster record={record} wide />
        <span className="record-featured__title-on-paper">{record.title}</span>
        <span className="record-meta">{metaLine(record)}</span>
      </button>
    )
  }
  return (
    <button type="button" className="record-featured" aria-label={`${record.title}, ${record.dateLabel}`} onClick={onOpen}>
      <span className="record-featured__photo">
        <img src={record.coverUrl} alt="" loading="lazy" />
        <span className="record-featured__copy">
          <span className="record-featured__title">{record.title}</span>
          <span className="record-featured__meta">{metaLine(record)}</span>
        </span>
      </span>
      {record.excerpt && <span className="record-featured__line">{record.excerpt}</span>}
    </button>
  )
}

/**
 * 아직 남기지 않은 지난 하루. 진한 잉크 카드로 맨 위에 띄워 기록으로 이어지게 한다.
 *
 * @param {object} props
 * @param {object} props.record 가장 최근의 남기기 전 하루
 * @param {number} props.others 그 밖에 남기기 전인 하루 수(불러온 범위 안)
 * @param {() => void} props.onOpen 하루 상세(기록 쓰기)로 간다
 */
export function PendingDayCard({ record, others, onOpen }) {
  return (
    <section className="records-pending" aria-label="남기기 전 하루">
      <span className="records-pending__copy">
        <span className="records-pending__eyebrow">남기기 전 · {record.dateLabel}{others > 0 ? ` 외 ${others}개` : ''}</span>
        <strong className="records-pending__title">{record.title}</strong>
        <span className="records-pending__body">사진 한 장이나 한 줄이면 충분해요</span>
      </span>
      <button type="button" className="records-pending__button" aria-label={`${record.title} 남기기`} onClick={onOpen}>남기기</button>
    </section>
  )
}

/**
 * 1년 전 오늘 남긴 하루. 사진이 있으면 사진 위에, 없으면 연분홍 종이 위에 띄운다.
 *
 * @param {object} props
 * @param {object} props.record 작년 오늘의 기록
 * @param {() => void} props.onOpen 하루 상세로 간다
 * @param {import('react').ReactNode} [props.action] 오른쪽 아래에 얹을 행동(같은 코스로 다시 가기)
 *
 * 카드 전체를 누르는 버튼과 행동 버튼을 형제로 둔다. 버튼 안에 버튼을 넣으면 잘못된 HTML이다.
 */
export function OnThisDayCard({ record, onOpen, action }) {
  return (
    <section className={`records-onthisday${record.coverUrl ? '' : ' records-onthisday--paper'}`} aria-label="1년 전 오늘">
      {record.coverUrl && <img src={record.coverUrl} alt="" loading="lazy" />}
      <button type="button" className="records-onthisday__open" aria-label={`1년 전 오늘, ${record.title}`} onClick={onOpen} />
      <span className="records-onthisday__row">
        <span className="records-onthisday__copy">
          <span className="records-onthisday__eyebrow">1년 전 오늘 · {record.dateKey.replaceAll('-', '.')}</span>
          <span className="records-onthisday__title">{record.title}</span>
        </span>
        {action}
      </span>
    </section>
  )
}

/**
 * 앨범의 달 제목. 올해는 '11월', 지난해부터는 '2025년 11월'.
 *
 * @param {object} props
 * @param {string} props.monthKey 'YYYY-MM'
 * @param {number} props.thisYear 올해(서비스 시간대 기준)
 */
export function MonthHeading({ monthKey, thisYear }) {
  const [year, month] = monthKey.split('-').map(Number)
  return <h2 className="records-month">{year === thisYear ? `${month}월` : `${year}년 ${month}월`}</h2>
}
