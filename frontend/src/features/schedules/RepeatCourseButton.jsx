import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { duplicateSchedule } from '../../shared/api/schedules'
import { getApiErrorMessage } from '../../shared/api/apiError'
import { DateSheet } from '../../shared/components/date-sheets/DateSheet'
import { todayKey } from '../../shared/components/date-sheets/dateKeys'
import './repeat-course.css'

/** 한국 시간(UTC+9). 서비스 시간대는 서머타임이 없어 고정 오프셋으로 계산해도 된다. */
const SEOUL_OFFSET_MS = 9 * 60 * 60 * 1000

/**
 * 하루의 시각과 길이는 그대로 두고 날짜만 옮긴다. 모바일 shiftToDay와 같은 규칙이다.
 *
 * @param {string} startAt 원본 시작 시각(UTC ISO)
 * @param {string} endAt 원본 종료 시각(UTC ISO)
 * @param {string} dayKey 새로 시작할 날(YYYY-MM-DD, 한국 날짜)
 * @returns {{startAt: string, endAt: string}} 새 시작·종료 시각(UTC ISO)
 *
 * 토요일 14:00~19:00에 다녀온 코스면 새 날도 14:00~19:00이다. 1박 2일이면 새 날부터
 * 같은 길이만큼 이어진다. 시각은 한국 시간 기준으로 읽어 브라우저 시간대와 상관없게 한다.
 */
export function shiftToDay(startAt, endAt, dayKey) {
  const start = new Date(startAt).getTime()
  const duration = new Date(endAt).getTime() - start
  // 원본 시작의 한국 시각(시:분:초)을 꺼내 새 날짜에 붙인다.
  const seoulTime = new Date(start + SEOUL_OFFSET_MS).toISOString().slice(11, 19)
  const newStart = new Date(`${dayKey}T${seoulTime}+09:00`).getTime()
  return { startAt: new Date(newStart).toISOString(), endAt: new Date(newStart + duration).toISOString() }
}

/**
 * 같은 코스로 다시 가기 버튼. 누르면 날짜 시트가 열리고, 고른 날로 계획을 복제한 뒤
 * 새 하루 상세로 간다(docs/API_SPEC.md 5.9절). 모바일 RepeatCourseButton과 같은 동작이다.
 *
 * @param {object} props
 * @param {{id: number|string, title: string, startAt: string, endAt: string}} props.source 다시 갈 하루
 * @param {(message: string) => void} props.onError 실패 안내를 띄울 스낵바
 * @param {'button'|'pill'} [props.variant='button'] button: 하루 상세의 넓은 버튼, pill: 사진 위 작은 알약
 *
 * 묻는 것은 날짜 하나뿐이고 시각·길이는 원본을 그대로 쓴다. 지난 날짜는 시트에서 고를 수
 * 없게 막는다. 이미 지나간 날에 계획을 만들면 "다시 간다"가 아니라 기록 대기 하루가 생길 뿐이다.
 */
export function RepeatCourseButton({ source, onError, variant = 'button' }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const trigger = useRef(null)
  const [picking, setPicking] = useState(false)
  const repeat = useMutation({
    mutationFn: (dayKey) => duplicateSchedule(source.id, shiftToDay(source.startAt, source.endAt, dayKey)),
    onSuccess: (created) => {
      // 새 하루가 달력·홈·일정 목록에 바로 보이게 한다.
      queryClient.invalidateQueries({ queryKey: ['schedules'] })
      navigate(`/schedules/${created.id}`, { state: { notice: '같은 코스로 새 하루를 만들었어요.' } })
    },
    onError: (error) => onError(getApiErrorMessage(error)),
  })

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={variant === 'pill' ? 'repeat-course repeat-course--pill' : 'repeat-course'}
        aria-label={`${source.title}, 같은 코스로 다시 가기`}
        aria-busy={repeat.isPending}
        disabled={repeat.isPending}
        onClick={() => setPicking(true)}
      >
        {repeat.isPending ? '만드는 중…' : variant === 'pill' ? '다시 가기' : '같은 코스로 다시 가기'}
      </button>
      {picking && (
        <DateSheet
          title="언제 다시 갈까요?"
          value={todayKey()}
          min={todayKey()}
          onChange={(dayKey) => { if (dayKey) repeat.mutate(dayKey) }}
          onClose={() => setPicking(false)}
          returnFocus={trigger}
        />
      )}
    </>
  )
}
