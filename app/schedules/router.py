"""일정 엔드포인트.

경로가 두 갈래다 (docs/API_SPEC.md 5장).

- `/spaces/{space_id}/schedules` — 목록·생성. 어느 스페이스인지 경로가 말해준다.
- `/schedules/{schedule_id}` — 상세·수정·삭제·완료·복제. 일정 id만으로 찾는다.

권한 검사는 의존성이 라우터 진입 전에 끝낸다. 앞쪽은 `MemberContext`(그 스페이스의
활성 멤버인가), 뒤쪽은 `ScheduleMemberContext`(그 일정이 속한 스페이스의 활성 멤버인가)다.
"""

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request, status

from app.audit import service as audit
from app.audit.models import AuditAction
from app.auth.dependencies import CurrentUser, DbSession
from app.schedules import service
from app.schedules.dependencies import ScheduleMemberContext
from app.schedules.schemas import (
    CollectionResponse,
    OptimizationPreviewResponse,
    SCHEDULE_STATUSES,
    ScheduleCreateRequest,
    ScheduleDuplicateRequest,
    ScheduleListResponse,
    ScheduleResponse,
    ScheduleUpdateRequest,
)
from app.spaces.dependencies import MemberContext, SpaceContext, load_member_space

# 스페이스 하위 경로. 경로 파라미터 이름이 spaces 라우터와 같아야 MemberContext가
# {space_id}를 읽을 수 있다.
space_schedules_router = APIRouter(prefix="/spaces/{space_id}/schedules", tags=["schedules"])
schedules_router = APIRouter(prefix="/schedules", tags=["schedules"])

# 감사 로그의 resource_type 값
RESOURCE_SCHEDULE = "schedule"

IncludeQuery = Annotated[
    str | None,
    Query(
        alias="include",
        pattern="^places$",
        description=(
            "`places`를 주면 각 일정에 장소 목록이 함께 담긴다. "
            "생략하면 응답의 places는 null이다."
        ),
    ),
]


@space_schedules_router.get("/collection", response_model=CollectionResponse)
def get_collection(
    context: MemberContext,
    db: DbSession,
    kind: Literal["schedules", "records"] = "schedules",
    q: Annotated[str, Query(max_length=100)] = "",
    from_date: Annotated[date | None, Query(alias="from")] = None,
    to_date: Annotated[date | None, Query(alias="to")] = None,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 24,
) -> CollectionResponse:
    """모아보기. 생략한 날짜 경계는 제한하지 않고 일정 시작일 최신순으로 조회한다."""
    return service.list_collection(db, context.space, kind, q, from_date, to_date, cursor, limit)

StatusQuery = Annotated[
    str | None,
    Query(
        # 함수 인자 이름은 status_filter지만 쿼리 키는 명세대로 status여야 한다.
        # (status는 fastapi.status와 이름이 겹쳐 인자명으로 쓰기 어렵다)
        alias="status",
        pattern=f"^({'|'.join(SCHEDULE_STATUSES)})$",
        description="planned / completed / canceled 중 하나. 생략하면 전체",
    ),
]


@space_schedules_router.get(
    "",
    response_model=ScheduleListResponse,
    summary="기간별 일정 목록",
    description=(
        "스페이스의 일정을 start_at 오름차순으로 돌려준다. "
        "`from`/`to`는 `YYYY-MM-DD`이며 **한국 시간(Asia/Seoul) 기준 하루**로 해석한다. "
        "생략하면 이번 달 1일부터 말일까지다. "
        "기간에 걸치기만 하면 포함되므로, 여러 날에 걸친 일정은 시작·종료가 범위 밖이어도 나온다. "
        "`include=places`를 주면 각 일정의 장소가 방문 순서대로 함께 담긴다."
    ),
)
def list_schedules(
    context: MemberContext,
    db: DbSession,
    from_date: Annotated[date | None, Query(alias="from", description="조회 시작일 (그날 포함)")] = None,
    to_date: Annotated[date | None, Query(alias="to", description="조회 종료일 (그날 포함)")] = None,
    status_filter: StatusQuery = None,
    include: IncludeQuery = None,
) -> ScheduleListResponse:
    """기간별 일정 목록 조회. 캘린더와 일정 목록 화면이 사용한다.

    홈 화면은 하루의 장소를 지도에 찍어야 해서 `include=places`로 부른다. 캘린더는
    장소가 필요 없으므로 생략해 응답을 가볍게 유지한다.
    """
    items = service.list_schedules(
        db,
        context.space,
        from_date,
        to_date,
        status_filter,
        include_places=include == "places",
    )
    return ScheduleListResponse(items=items)


@space_schedules_router.post(
    "",
    response_model=ScheduleResponse,
    status_code=status.HTTP_201_CREATED,
    summary="일정 생성",
    description=(
        "현재 스페이스에 일정을 만든다. 활성 멤버라면 누구나 만들 수 있다. "
        "`space_id`는 경로에서 정해지므로 본문에 넣지 않는다."
    ),
)
def create_schedule(
    payload: ScheduleCreateRequest,
    context: MemberContext,
    request: Request,
    current_user: CurrentUser,
    db: DbSession,
) -> ScheduleResponse:
    """일정 생성."""
    schedule = service.create_schedule(
        db,
        context.space,
        current_user,
        title=payload.title,
        description=payload.description,
        start_at=payload.start_at,
        end_at=payload.end_at,
    )
    audit.record(
        db,
        AuditAction.SCHEDULE_CREATED,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type=RESOURCE_SCHEDULE,
        resource_id=schedule.id,
        request=request,
        detail={"title": schedule.title, "space_id": context.space.id},
    )
    return service.load_response(db, schedule)


@schedules_router.get(
    "/{schedule_id}",
    response_model=ScheduleResponse,
    summary="일정 상세",
    description="일정 하나를 돌려준다. 그 일정이 속한 스페이스의 활성 멤버만 볼 수 있다.",
)
def get_schedule(context: ScheduleMemberContext, db: DbSession) -> ScheduleResponse:
    """일정 상세 조회."""
    return service.load_response(db, context.schedule)


@schedules_router.patch(
    "/{schedule_id}",
    response_model=ScheduleResponse,
    summary="일정 수정",
    description=(
        "보낸 필드만 변경한다. 활성 멤버라면 남이 만든 일정도 수정할 수 있다 "
        "(함께 만드는 일정이므로). `description`에 null을 보내면 내용이 지워진다."
    ),
)
def update_schedule(
    payload: ScheduleUpdateRequest,
    context: ScheduleMemberContext,
    request: Request,
    current_user: CurrentUser,
    db: DbSession,
) -> ScheduleResponse:
    """일정 수정."""
    # exclude_unset으로 "안 보낸 필드"와 "null로 보낸 필드"를 구분한다.
    # 이게 없으면 title만 바꾸려는 요청이 description까지 null로 지워버린다.
    changes = payload.model_dump(exclude_unset=True)
    schedule = service.update_schedule(db, context.schedule, changes)
    audit.record(
        db,
        AuditAction.SCHEDULE_UPDATED,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type=RESOURCE_SCHEDULE,
        resource_id=schedule.id,
        request=request,
        detail={"fields": sorted(changes)},
    )
    return service.load_response(db, schedule)


@schedules_router.post(
    "/{schedule_id}/complete",
    response_model=ScheduleResponse,
    summary="일정 완료 표시",
    description=(
        "일정을 완료 상태로 바꾼다. 이미 완료인 일정에 다시 호출해도 성공한다 "
        "(재시도해도 결과가 같도록)."
    ),
)
def complete_schedule(context: ScheduleMemberContext, db: DbSession) -> ScheduleResponse:
    """일정 완료 표시."""
    schedule = service.complete_schedule(db, context.schedule)
    return service.load_response(db, schedule)


@schedules_router.post(
    "/{schedule_id}/duplicate",
    response_model=ScheduleResponse,
    status_code=status.HTTP_201_CREATED,
    summary="같은 코스로 다시 가기 (일정 복제)",
    description=(
        "일정의 계획(제목·설명, 장소의 순서·예정 시각·메모·상세주소)을 새 날짜의 일정으로 "
        "복제한다. 방문 여부는 비우고, 그날의 기록(글·사진·타임라인)과 완료 상태는 옮기지 "
        "않는다. 원본 스페이스의 활성 멤버면 누구나 부를 수 있다. `space_id`를 주면 그 "
        "스페이스에 만들며, 요청자가 그곳의 활성 멤버가 아니면 `SPACE_NOT_FOUND`(404)다. "
        "응답은 새 일정이고 `places`가 채워져 있다."
    ),
)
def duplicate_schedule(
    payload: ScheduleDuplicateRequest,
    context: ScheduleMemberContext,
    request: Request,
    current_user: CurrentUser,
    db: DbSession,
) -> ScheduleResponse:
    """같은 코스로 다시 가기."""
    source = context.schedule
    # 대상 스페이스를 안 주면 원본과 같은 곳이다. 원본 멤버십은 의존성이 이미 확인했다.
    target = (
        load_member_space(db, payload.space_id, current_user)
        if payload.space_id is not None and payload.space_id != source.space.uuid
        else SpaceContext(source.space, context.membership)
    )
    duplicate = service.duplicate_schedule(
        db,
        source,
        target.space,
        current_user,
        start_at=payload.start_at,
        end_at=payload.end_at,
        title=payload.title,
    )
    audit.record(
        db,
        AuditAction.SCHEDULE_DUPLICATED,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type=RESOURCE_SCHEDULE,
        resource_id=duplicate.id,
        request=request,
        detail={"source_schedule_id": source.id, "title": duplicate.title, "space_id": target.space.id},
    )
    return service.load_response_with_places(db, duplicate)


@schedules_router.post(
    "/{schedule_id}/optimization-preview",
    response_model=OptimizationPreviewResponse,
    summary="장소 순서 최적화 미리보기",
    description=(
        "담은 장소를 가까운 순으로 다시 배열해 **제안만 한다.** 일정은 바뀌지 않으며, "
        "적용하려면 응답의 `suggested.schedule_place_ids`를 순서 변경 API로 보낸다. "
        "**직선거리 기준이다.** 실제 도로·도보 경로가 아니다. 그리고 거리만 보기 때문에 "
        "'카페 → 저녁 → 술'처럼 순서에 뜻이 있는 하루를 뒤섞을 수 있어, 사람이 보고 "
        "판단하도록 미리보기로 둔다. 첫 장소는 출발지로 보고 고정한다."
    ),
)
def optimization_preview(context: ScheduleMemberContext) -> OptimizationPreviewResponse:
    """장소 순서 최적화 미리보기."""
    return service.build_optimization_preview(context.schedule)


@schedules_router.delete(
    "/{schedule_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="일정 삭제",
    description=(
        "일정을 삭제한다. 스페이스 owner는 모든 일정을, 일반 멤버는 본인이 만든 일정만 "
        "지울 수 있다. 지운 일정과 딸린 장소·일기·사진·타임라인은 이후 모든 조회에서 "
        "404다. 행은 지우지 않고 사용 안 함으로 표시한다(소프트 삭제)."
    ),
)
def delete_schedule(
    context: ScheduleMemberContext,
    request: Request,
    current_user: CurrentUser,
    db: DbSession,
) -> None:
    """일정 삭제."""
    service.ensure_can_delete(db, context.schedule, context.membership, current_user)
    service.delete_schedule(db, context.schedule)
    # 소프트 삭제라 커밋 뒤에도 행이 남아 있어 id·제목을 그대로 읽을 수 있다.
    audit.record(
        db,
        AuditAction.SCHEDULE_DELETED,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type=RESOURCE_SCHEDULE,
        resource_id=context.schedule.id,
        request=request,
        detail={"title": context.schedule.title},
    )
    return None
