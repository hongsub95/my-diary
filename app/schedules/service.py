"""일정 비즈니스 로직.

접근 권한은 이 모듈이 판단하지 않는다. 라우터가 `MemberContext`(스페이스 멤버 확인)와
`ScheduleContext`(일정이 속한 스페이스의 멤버 확인)를 거친 뒤에 호출하므로, 여기서는
"이미 볼 수 있는 일정"이라는 전제로 규칙만 다룬다. 예외는 삭제 권한 하나뿐이다.
"""

from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_, select, tuple_
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.config import get_settings
from app.diaries.models import DiaryEntry, DiaryPhoto, DiaryTimelineItem
from app.places import service as places_service
from app.places.models import Place, SchedulePlace
from app.places.schemas import SchedulePlaceResponse
from app.schedules.errors import (
    InvalidDateRangeError,
    InvalidTimeRangeError,
    ScheduleForbiddenError,
)
from app.core.storage import build_media_url
from app.schedules.experience import DiaryContent, build_excerpt, resolve_phase
from app.schedules.schemas import (
    SCHEDULE_STATUS_COMPLETED,
    DiaryRecordSummaryResponse,
    ScheduleAuthorResponse,
    ScheduleResponse,
    CollectionResponse,
)
from app.schedules.models import SCHEDULE_IN_USE, SCHEDULE_NOT_IN_USE, Schedule
from app.spaces.models import SPACE_ROLE_OWNER, Space, SpaceMember
from app.users.models import User

settings = get_settings()


def list_collection(
    db: Session, space: Space, kind: str, query: str,
    from_date: date | None, to_date: date | None, cursor: str | None, limit: int,
) -> CollectionResponse:
    """날짜·검색 조건을 먼저 적용한 뒤 커서로 그리드 한 페이지를 읽는다."""
    from app.diaries.feed_service import (
        _has_content_condition, _past_or_completed_condition, decode_cursor, encode_cursor,
    )
    from app.diaries.errors import InvalidDiaryCursorError

    if from_date and to_date and from_date > to_date:
        raise InvalidDateRangeError()
    conditions = [Schedule.space_id == space.id, Schedule.use == SCHEDULE_IN_USE]
    if kind == "records":
        conditions.extend([*_past_or_completed_condition(), _has_content_condition()])
    tz = _service_timezone()
    if from_date:
        conditions.append(Schedule.start_at >= datetime.combine(from_date, time.min, tzinfo=tz))
    if to_date:
        # 날짜 최댓값에서도 다음 날 계산이 넘치지 않게 해당 날짜의 끝으로 비교한다.
        conditions.append(Schedule.start_at <= datetime.combine(to_date, time.max, tzinfo=tz))
    query = query.strip()
    if query:
        matches = [
            Schedule.title.icontains(query, autoescape=True),
            Schedule.description.icontains(query, autoescape=True),
            select(SchedulePlace.id).join(Place, SchedulePlace.place_id == Place.id)
            .where(SchedulePlace.schedule_id == Schedule.id,
                   Place.name.icontains(query, autoescape=True)).exists(),
        ]
        if kind == "records":
            matches.append(select(DiaryEntry.id).where(
                DiaryEntry.schedule_id == Schedule.id,
                DiaryEntry.content.icontains(query, autoescape=True),
            ).exists())
        conditions.append(or_(*matches))
    if cursor:
        cursor_at, cursor_id = decode_cursor(cursor)
        if cursor_at.tzinfo is None or cursor_id < 1:
            raise InvalidDiaryCursorError()
        conditions.append(tuple_(Schedule.start_at, Schedule.id) < tuple_(cursor_at, cursor_id))
    rows = db.execute(
        select(Schedule, _place_count_column(), *_SUMMARY_COLUMNS)
        .options(joinedload(Schedule.space), joinedload(Schedule.created_by_user))
        .where(*conditions).order_by(Schedule.start_at.desc(), Schedule.id.desc()).limit(limit + 1)
    ).all()
    page = rows[:limit]
    return CollectionResponse(
        items=[to_response(row[0], row[1], row[2:]) for row in page],
        next_cursor=encode_cursor(page[-1][0].start_at, page[-1][0].id)
        if len(rows) > limit else None,
    )


def _service_timezone() -> ZoneInfo:
    """날짜 파라미터를 해석할 기준 시간대.

    get_settings()가 캐시되므로 매번 ZoneInfo를 만드는 비용은 무시할 수 있다.
    """
    return ZoneInfo(settings.service_timezone)


def resolve_date_range(from_date: date | None, to_date: date | None) -> tuple[datetime, datetime]:
    """`YYYY-MM-DD` 조회 파라미터를 UTC 시각 범위로 바꾼다.

    :param from_date: 조회 시작일. None이면 이번 달 1일
    :param to_date: 조회 종료일(그날 포함). None이면 from_date가 속한 달의 말일
    :raises InvalidDateRangeError: from이 to보다 뒤일 때
    :return: (범위 시작, 범위 끝) — 끝은 **미포함**인 UTC 시각

    날짜를 서비스 기준 시간대(기본 Asia/Seoul)의 하루로 해석한다. UTC로 해석하면
    한국 시간 오전 0~9시 약속이 달 경계에서 목록에 안 잡힌다. 예를 들어 8월 1일
    오전 6시(KST) 약속은 UTC로 7월 31일 21시라, `from=2026-08-01`을 UTC로 읽으면
    8월 목록에서 사라진다.

    끝을 '말일 23:59:59'가 아니라 '다음 날 0시 미만'으로 잡는 이유: 초 단위로 자르면
    23:59:59.5 같은 값이 조용히 빠진다.
    """
    tz = _service_timezone()

    if from_date is None:
        from_date = datetime.now(tz).date().replace(day=1)
    if to_date is None:
        to_date = _last_day_of_month(from_date)

    if from_date > to_date:
        raise InvalidDateRangeError()

    range_start = datetime.combine(from_date, time.min, tzinfo=tz)
    # to_date 그날까지 포함해야 하므로 하루를 더해 그 시작 직전까지로 잡는다.
    range_end = datetime.combine(to_date + timedelta(days=1), time.min, tzinfo=tz)

    return range_start.astimezone(timezone.utc), range_end.astimezone(timezone.utc)


def _last_day_of_month(day: date) -> date:
    """주어진 날짜가 속한 달의 말일."""
    # 다음 달 1일에서 하루를 빼면 말일이다. 달마다 다른 일수와 윤년을 직접 다루지 않아도 된다.
    first_of_next_month = (day.replace(day=1) + timedelta(days=32)).replace(day=1)
    return first_of_next_month - timedelta(days=1)


def _place_count_column():
    """일정별 장소 개수를 세는 상관 서브쿼리.

    목록을 만들 때 일정마다 따로 세면 N+1 질의가 된다. 한 번의 질의로 끝내기 위해
    select 절에 서브쿼리로 넣는다.
    """
    return (
        select(func.count(SchedulePlace.id))
        .where(SchedulePlace.schedule_id == Schedule.id)
        .correlate(Schedule)
        .scalar_subquery()
    )


def _count_column(model):
    """일정에 달린 어떤 표의 행 수를 세는 상관 서브쿼리.

    본문·사진·타임라인이 서로 다른 표에 있어 같은 모양의 서브쿼리가 세 번 필요하다.
    목록에서 일정마다 따로 세면 N+1 질의가 되므로 select 절에 함께 넣는다.
    """
    return (
        select(func.count(model.id))
        .where(model.schedule_id == Schedule.id)
        .correlate(Schedule)
        .scalar_subquery()
    )


def _cover_photo_column(key_column):
    """대표 사진의 저장 키를 가져오는 상관 서브쿼리.

    :param key_column: DiaryPhoto.storage_key 또는 DiaryPhoto.thumbnail_key

    대표는 is_cover가 켜진 사진이고, 지정이 없으면 맨 앞 사진이다. 그 규칙을
    "is_cover 내림차순 → sort_order → id"로 한 번에 표현해 첫 행만 꺼낸다.
    화면마다 이 규칙을 다시 구현하면 목록과 상세의 대표 사진이 달라질 수 있다.
    """
    return (
        select(key_column)
        .where(DiaryPhoto.schedule_id == Schedule.id)
        .correlate(Schedule)
        .order_by(DiaryPhoto.is_cover.desc(), DiaryPhoto.sort_order, DiaryPhoto.id)
        .limit(1)
        .scalar_subquery()
    )


def _diary_excerpt_column():
    """가장 먼저 쓰인 본문을 가져오는 상관 서브쿼리. 자르는 일은 파이썬이 한다."""
    return (
        select(DiaryEntry.content)
        .where(DiaryEntry.schedule_id == Schedule.id)
        .correlate(Schedule)
        .order_by(DiaryEntry.created_at, DiaryEntry.id)
        .limit(1)
        .scalar_subquery()
    )


# 기록 요약을 만드는 데 필요한 값들. select 절에 이 순서대로 들어가고 같은 순서로 풀린다.
_SUMMARY_COLUMNS = (
    _count_column(DiaryEntry),
    _count_column(DiaryPhoto),
    _count_column(DiaryTimelineItem),
    _cover_photo_column(DiaryPhoto.storage_key),
    _cover_photo_column(DiaryPhoto.thumbnail_key),
    _diary_excerpt_column(),
)


def build_summary(row) -> tuple[DiaryContent, DiaryRecordSummaryResponse]:
    """질의 결과 조각을 기록 요약으로 바꾼다.

    :param row: _SUMMARY_COLUMNS와 같은 순서의 값 6개
    :return: (개수 묶음, 응답용 요약) — 개수 묶음은 phase 판정에 쓰인다
    """
    text_count, photo_count, timeline_count, cover_key, cover_thumb_key, excerpt = row
    content = DiaryContent(
        diary_text_count=text_count,
        photo_count=photo_count,
        timeline_count=timeline_count,
    )
    summary = DiaryRecordSummaryResponse(
        has_content=content.has_any,
        has_diary_text=bool(text_count),
        photo_count=photo_count,
        timeline_count=timeline_count,
        # 썸네일이 아직 없으므로 원본으로 대신한다. 화면은 이 값 하나만 보면 되고,
        # 나중에 썸네일 생성이 붙으면 자동으로 가벼운 쪽이 담긴다.
        cover_thumbnail_url=build_media_url(cover_thumb_key or cover_key),
        diary_excerpt=build_excerpt(excerpt),
    )
    return content, summary


def to_response(
    schedule: Schedule,
    place_count: int,
    summary_row,
    places: list[SchedulePlaceResponse] | None = None,
) -> ScheduleResponse:
    """Schedule 모델을 API 응답 형태로 바꾼다.

    :param schedule: space와 created_by_user가 이미 로드된 일정
    :param place_count: 이 일정에 담긴 장소 수
    :param summary_row: _SUMMARY_COLUMNS와 같은 순서의 값 6개
    :param places: 장소 목록. None이면 응답에서도 null이 되어 "요청하지 않았다"는
        뜻이 된다. 빈 리스트는 "요청했는데 장소가 없다"로 다르게 읽힌다.
    """
    content, summary = build_summary(summary_row)
    return ScheduleResponse(
        id=schedule.id,
        space_id=schedule.space.uuid,
        space_name=schedule.space.name,
        title=schedule.title,
        description=schedule.description,
        start_at=schedule.start_at,
        end_at=schedule.end_at,
        status=schedule.status,
        completed_at=schedule.completed_at,
        created_by=ScheduleAuthorResponse.model_validate(schedule.created_by_user),
        place_count=place_count,
        # 본문뿐 아니라 사진·타임라인까지 합산한다. 사진만 남긴 하루도 기록이 있는 하루다.
        has_diary=content.has_any,
        experience_phase=resolve_phase(
            schedule.status, schedule.start_at, schedule.end_at, content
        ),
        record_summary=summary,
        places=places,
    )


def list_schedules(
    db: Session,
    space: Space,
    from_date: date | None,
    to_date: date | None,
    status: str | None,
    include_places: bool = False,
) -> list[ScheduleResponse]:
    """스페이스의 기간별 일정 목록을 start_at 오름차순으로 돌려준다.

    :param db: DB 세션
    :param space: 조회 대상 스페이스 (권한 검사는 라우터에서 끝남)
    :param from_date: 조회 시작일. None이면 이번 달 1일
    :param to_date: 조회 종료일. None이면 from_date가 속한 달의 말일
    :param status: planned/completed/canceled 중 하나. None이면 전체
    :param include_places: True면 각 일정에 장소 목록을 함께 담는다. 홈 화면처럼
        하루의 장소와 방문 순서를 지도에 찍어야 하는 화면이 쓴다. False면 응답의
        places가 null이 되고 질의도 나가지 않는다.
    :raises InvalidDateRangeError: from이 to보다 뒤일 때
    """
    range_start, range_end = resolve_date_range(from_date, to_date)

    # 기간에 '겹치는' 일정을 모두 가져온다. start_at만 범위에 넣으면, 7월 30일에
    # 시작해 8월 2일에 끝나는 여행이 8월 캘린더에서 통째로 사라진다.
    #
    # 끝나는 순간이 범위 시작과 정확히 같은 일정(7월 31일 23시~24시 KST)은 제외한다.
    # 8월에 머문 시간이 0이라 8월 달력에 띄우면 어색하다. 다만 start_at == end_at인
    # 순간 일정은 그 논리로 지우면 안 되므로, 시작이 범위 안이면 살린다.
    conditions = [
        Schedule.space_id == space.id,
        # 지운 일정은 캘린더·홈·일정 목록 어디에도 나오지 않는다.
        Schedule.use == SCHEDULE_IN_USE,
        Schedule.start_at < range_end,
        or_(Schedule.end_at > range_start, Schedule.start_at >= range_start),
    ]
    if status is not None:
        conditions.append(Schedule.status == status)

    # space와 작성자를 함께 읽어 응답을 만들 때 추가 질의가 나가지 않게 한다.
    options = [joinedload(Schedule.space), joinedload(Schedule.created_by_user)]
    if include_places:
        # 장소는 일정당 여러 건이라 joinedload로 붙이면 일정 행이 장소 수만큼 복제된다.
        # selectinload는 일정을 먼저 읽고 장소를 IN 한 번으로 가져오므로, 일정이 몇
        # 개든 질의는 두 번으로 끝난다.
        options.append(selectinload(Schedule.places).joinedload(SchedulePlace.place))

    rows = db.execute(
        select(Schedule, _place_count_column(), *_SUMMARY_COLUMNS)
        .options(*options)
        .where(*conditions)
        .order_by(Schedule.start_at, Schedule.id)
    ).all()

    # 같은 start_at이 여럿일 때 순서가 뒤집히지 않도록 id를 2차 정렬 기준으로 뒀다.
    return [
        to_response(
            row[0],
            row[1],
            row[2:],
            _places_response(row[0]) if include_places else None,
        )
        for row in rows
    ]


def _places_response(schedule: Schedule) -> list[SchedulePlaceResponse]:
    """이미 로드된 장소를 방문 순서대로 응답 형태로 바꾼다.

    :param schedule: places와 각 장소의 place가 로드된 일정

    정렬 기준을 GET /schedules/{id}/places와 똑같이 (sort_order, id)로 맞춘다.
    관계 정의는 sort_order까지만 정렬하므로, 같은 순서 값이 겹치면 두 API가 서로
    다른 차례로 장소를 보여줄 수 있다. 화면에는 순서가 숫자로 찍히기 때문에 이런
    불일치는 사용자 눈에 바로 띈다.
    """
    ordered = sorted(schedule.places, key=lambda item: (item.sort_order, item.id))
    return [places_service.to_response(item) for item in ordered]


def load_response(db: Session, schedule: Schedule) -> ScheduleResponse:
    """일정 하나의 응답을 만든다. 장소 수와 기록 요약을 한 번의 질의로 가져온다."""
    row = db.execute(
        select(_place_count_column(), *_SUMMARY_COLUMNS).where(Schedule.id == schedule.id)
    ).one()
    return to_response(schedule, row[0], row[1:])


def create_schedule(
    db: Session,
    space: Space,
    user: User,
    title: str,
    description: str | None,
    start_at: datetime,
    end_at: datetime,
) -> Schedule:
    """새 일정을 만든다.

    :param space: 일정이 속할 스페이스
    :param user: 작성자. 표시용이며 접근 제어에는 쓰지 않는다
    :return: 생성된 Schedule
    """
    schedule = Schedule(
        space_id=space.id,
        created_by=user.id,
        title=title,
        description=description,
        start_at=start_at,
        end_at=end_at,
    )
    db.add(schedule)
    db.commit()
    db.refresh(schedule)
    return schedule


def duplicate_schedule(
    db: Session,
    source: Schedule,
    target_space: Space,
    user: User,
    start_at: datetime,
    end_at: datetime,
    title: str | None = None,
) -> Schedule:
    """같은 코스로 다시 가기. 지난(또는 다른) 하루의 계획을 새 날짜의 하루로 복제한다.

    :param source: 원본 일정 (요청자가 볼 수 있음은 라우터에서 확인함)
    :param target_space: 새 하루를 만들 스페이스 (요청자가 활성 멤버임은 라우터에서 확인함)
    :param user: 요청자. 새 하루의 작성자가 된다
    :param start_at: 새 하루의 시작 시각
    :param end_at: 새 하루의 종료 시각
    :param title: 새 제목. None이면 원본 제목
    :return: 만들어진 일정

    복사하는 것은 **계획**뿐이다. 제목·설명, 그리고 장소마다 방문 순서·예정 시각·메모·
    상세주소. 방문 여부는 새 하루에서 다시 체크해야 하므로 비운다.

    복사하지 않는 것은 **그날의 기록**이다. 글·사진·타임라인은 그 하루에만 속한 기억이라,
    새 하루로 옮기면 아직 오지 않은 하루에 지난 기억이 붙는다. 상태도 새로 시작한다
    (planned, completed_at 없음).

    장소 행(Place)은 새로 만들지 않고 같은 것을 가리킨다. 같은 가게를 두 번 만들면
    "같은 곳에 다시 갔다"를 장소 기준으로 셀 수 없게 된다.

    일정과 장소를 한 커밋으로 만든다. 장소 복사가 중간에 실패해 빈 하루만 남는 일이 없게 한다.
    """
    duplicate = Schedule(
        space_id=target_space.id,
        created_by=user.id,
        title=title or source.title,
        description=source.description,
        start_at=start_at,
        end_at=end_at,
    )
    db.add(duplicate)
    # 장소 행이 새 일정 id를 가리켜야 하므로 커밋 전에 id만 먼저 받는다.
    db.flush()

    # 원본 순서를 그대로 지키되 번호는 0부터 다시 매긴다. 원본에 지웠다 넣은 흔적으로
    # 순서 값에 구멍이 있어도 새 하루에는 물려주지 않는다.
    ordered = sorted(source.places, key=lambda item: (item.sort_order, item.id))
    for index, item in enumerate(ordered):
        db.add(
            SchedulePlace(
                schedule_id=duplicate.id,
                place_id=item.place_id,
                sort_order=index,
                planned_time=item.planned_time,
                memo=item.memo,
                address_detail=item.address_detail,
                visited=False,
            )
        )

    db.commit()
    db.refresh(duplicate)
    return duplicate


def load_response_with_places(db: Session, schedule: Schedule) -> ScheduleResponse:
    """일정 하나의 응답을 장소 목록까지 담아 만든다.

    복제 직후처럼 "무엇이 담겼는지"를 바로 보여 줘야 하는 응답에 쓴다. 장소를 따로
    다시 부르지 않아도 화면이 새 하루를 그릴 수 있다.
    """
    row = db.execute(
        select(_place_count_column(), *_SUMMARY_COLUMNS).where(Schedule.id == schedule.id)
    ).one()
    return to_response(schedule, row[0], row[1:], places_service.list_places(db, schedule))


def update_schedule(db: Session, schedule: Schedule, changes: dict) -> Schedule:
    """일정을 부분 수정한다.

    :param changes: 실제로 요청 본문에 담겨 온 필드만 들어 있는 dict.
        "안 보냄"과 "null로 보냄"을 구분해야 description을 지울 수 있다.
    :raises InvalidTimeRangeError: 수정 결과 종료 시각이 시작 시각보다 앞서게 될 때
    """
    # 한쪽만 바꾸는 경우가 있으므로 기존 값과 합쳐서 최종 상태로 검사한다.
    # 예: end_at만 앞으로 당겨 기존 start_at보다 빨라지는 경우. 보낸 필드만 봐서는
    # 이 조합을 잡을 수 없어 DB CHECK 위반(500)까지 간다.
    new_start = changes.get("start_at", schedule.start_at)
    new_end = changes.get("end_at", schedule.end_at)
    if new_end < new_start:
        raise InvalidTimeRangeError()

    for field, value in changes.items():
        setattr(schedule, field, value)

    db.commit()
    db.refresh(schedule)
    return schedule


def complete_schedule(db: Session, schedule: Schedule) -> Schedule:
    """일정을 완료 상태로 바꾸고 완료 시각을 남긴다. 이미 완료여도 오류로 보지 않는다.

    같은 요청을 두 번 보내도 결과가 같아야 한다. 네트워크가 끊겨 재시도했을 때
    409를 받으면 클라이언트가 처리하기 번거롭기 때문이다.

    다만 completed_at은 이미 값이 있으면 덮어쓰지 않는다. 재시도할 때마다 시각이
    밀리면 "언제 다녀온 하루인가"가 요청 횟수에 따라 달라진다.
    """
    if schedule.completed_at is None:
        schedule.completed_at = datetime.now(timezone.utc)
    schedule.status = SCHEDULE_STATUS_COMPLETED
    db.commit()
    db.refresh(schedule)
    return schedule


def ensure_can_delete(db: Session, schedule: Schedule, membership: SpaceMember, user: User) -> None:
    """일정을 지울 권한이 있는지 확인한다.

    :param membership: 요청자의 이 스페이스 멤버십 (활성임이 보장됨)
    :param user: 요청자
    :raises ScheduleForbiddenError: 남이 만든 일정을 일반 멤버가 지우려 할 때

    스페이스 owner는 모든 일정을, 일반 멤버는 본인이 만든 일정만 지울 수 있다
    (docs/API_SPEC.md 4.6절). 개인 스페이스는 본인이 owner라 항상 통과한다.
    """
    if membership.role == SPACE_ROLE_OWNER:
        return
    if schedule.created_by == user.id:
        return
    raise ScheduleForbiddenError("다른 사람이 만든 일정은 삭제할 수 없습니다.")


def delete_schedule(db: Session, schedule: Schedule) -> None:
    """일정을 지운다. 행은 남기고 사용 안 함(use=0)으로 표시한다.

    :param schedule: 지울 일정 (권한 검사는 ensure_can_delete에서 끝남)

    행을 실제로 지우지 않는 이유: 외래키가 CASCADE라 장소·모든 작성자의 일기·사진·
    타임라인이 한 번에 사라진다. 공유 공간에서는 남이 쓴 기록까지 날아가는데, 잘못
    누른 삭제를 되돌릴 길이 없다. 표시만 바꾸면 운영자가 DB에서 되살릴 수 있다.

    딸린 행과 사진 파일은 건드리지 않는다. 일정이 모든 조회에서 걸러지므로 그 아래
    기록도 함께 보이지 않는다. 화면에서 다시 볼 수 없다는 점은 실제 삭제와 같다.

    use와 deleted_at은 한 커밋에서 함께 바꾼다. 둘이 어긋나면 "지웠는데 언제 지웠는지
    모르는" 행이 생겨 보관 기간을 셀 수 없다.
    """
    schedule.use = SCHEDULE_NOT_IN_USE
    schedule.deleted_at = func.now()
    db.commit()


def build_optimization_preview(schedule: Schedule) -> "OptimizationPreviewResponse":
    """담은 장소의 순서를 거리 기준으로 다시 배열해 제안한다.

    :param schedule: 장소가 함께 읽힌 일정
    :return: 지금 순서와 제안 순서, 줄어드는 거리

    좌표가 없는 장소(직접 입력)는 계산에서 빼고 **원래 순서를 유지한 채 뒤에 붙인다.**
    빼버리면 제안을 적용했을 때 그 장소가 사라지고, 중간에 끼워 넣으면 거리 계산과
    결과가 어긋난다.

    계산 근거는 직선거리다. 한계는 app/schedules/optimization.py에 적어 두었다.
    """
    from app.schedules.optimization import Point, optimize, total_distance_m
    from app.schedules.schemas import OptimizationOrder, OptimizationPreviewResponse

    places = sorted(schedule.places, key=lambda item: (item.sort_order, item.id))

    points: list[Point] = []
    skipped: list[int] = []
    for item in places:
        if item.place.latitude is None or item.place.longitude is None:
            skipped.append(item.id)
            continue
        points.append(Point(item.id, float(item.place.latitude), float(item.place.longitude)))

    suggested_points = optimize(points)
    current_total = total_distance_m(points)
    suggested_total = total_distance_m(suggested_points)
    saved = current_total - suggested_total

    # 너무 작은 차이는 제안하지 않는다. 이유는 optimization.py의 MIN_IMPROVEMENT_M 참고.
    from app.schedules.optimization import MIN_IMPROVEMENT_M

    recommended = saved >= MIN_IMPROVEMENT_M

    return OptimizationPreviewResponse(
        current=OptimizationOrder(
            schedule_place_ids=[point.place_id for point in points] + skipped,
            total_distance_m=round(current_total),
        ),
        suggested=OptimizationOrder(
            schedule_place_ids=[point.place_id for point in suggested_points] + skipped,
            total_distance_m=round(suggested_total),
        ),
        saved_distance_m=round(saved) if recommended else 0,
        recommended=recommended,
        skipped_place_ids=skipped,
    )
