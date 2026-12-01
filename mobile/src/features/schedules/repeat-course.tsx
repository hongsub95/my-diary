import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { getApiError } from '@/shared/api/api-error';
import { DateSheet } from '@/shared/components/date-sheets/date-sheet';
import { todayKey } from '@/shared/components/date-sheets/date-keys';
import { colors, radii } from '@/shared/theme';
import { useThemedStyles } from '@/shared/theme-context';
import { duplicateSchedule } from './schedule-api';
import { shiftToDay } from './schedule-dates';

/** 다시 갈 하루의 원본. 하루 상세와 기록 카드가 각자 가진 값에서 넘겨준다. */
export type RepeatSource = {
  id: number;
  title: string;
  /** 원래 시작·종료 시각(UTC ISO). 새 날에도 같은 시각·길이로 잡는다 */
  startAt: string;
  endAt: string;
};

/**
 * 같은 코스로 다시 가기 버튼. 누르면 날짜 시트가 열리고, 고른 날로 계획을 복제한 뒤
 * 새 하루 상세로 간다(API_SPEC 5.9절).
 *
 * @param source 다시 갈 하루
 * @param onNotice 실패 안내를 띄울 스낵바
 * @param variant button: 하루 상세의 넓은 버튼, pill: 사진 위에 얹는 작은 알약
 *
 * 묻는 것은 날짜 하나뿐이다. 시각과 길이는 원본을 그대로 쓴다. 다시 가는 코스는 대개
 * 같은 시간대에 다니고, 바꾸고 싶으면 새 하루에서 고치면 된다. 지난 날짜는 받지 않는다.
 * 이미 지나간 날에 계획을 만들면 "다시 간다"가 아니라 기록 대기 하루가 하나 더 생길 뿐이다.
 */
export function RepeatCourseButton({ source, onNotice, variant = 'button' }: {
  source: RepeatSource;
  onNotice: (message: string) => void;
  variant?: 'button' | 'pill';
}) {
  const styles = useThemedStyles(createStyles);
  const router = useRouter();
  const queryClient = useQueryClient();
  const [picking, setPicking] = useState(false);
  const repeat = useMutation({
    mutationFn: (dayKey: string) => duplicateSchedule(source.id, shiftToDay(source.startAt, source.endAt, dayKey)),
    onSuccess: (created) => {
      // 새 하루가 달력·홈·일정 목록에 바로 보이게 한다.
      queryClient.invalidateQueries({ queryKey: ['schedules'] });
      router.push({ pathname: '/schedules/[id]', params: { id: String(created.id), notice: '같은 코스로 새 하루를 만들었어요.' } });
    },
    onError: (error) => onNotice(getApiError(error).message),
  });

  const pick = (dayKey: string) => {
    if (!dayKey) return;
    if (dayKey < todayKey()) {
      onNotice('다시 갈 날은 오늘이나 그 뒤로 골라 주세요.');
      return;
    }
    repeat.mutate(dayKey);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${source.title}, 같은 코스로 다시 가기`}
        accessibilityState={{ busy: repeat.isPending }}
        disabled={repeat.isPending}
        onPress={() => setPicking(true)}
        style={({ pressed }) => [variant === 'pill' ? styles.pill : styles.button, pressed && styles.pressed]}>
        <Text style={variant === 'pill' ? styles.pillText : styles.buttonText}>
          {repeat.isPending ? '만드는 중…' : variant === 'pill' ? '다시 가기' : '같은 코스로 다시 가기'}
        </Text>
      </Pressable>
      <DateSheet visible={picking} title="언제 다시 갈까요?" value={todayKey()} onChange={pick} onClose={() => setPicking(false)} />
    </>
  );
}

const createStyles = () => StyleSheet.create({
  pressed: { opacity: 0.8 },
  // 다시 가기는 새 계획을 만드는 앞면 행동이라 잉크 테두리로 둔다(뒷면 버튼인 로즈와 구분).
  button: { alignItems: 'center', borderColor: colors.text, borderRadius: radii.md, borderWidth: 1.5, justifyContent: 'center', minHeight: 48, paddingHorizontal: 16 },
  buttonText: { color: colors.text, fontSize: 15, fontWeight: '700' },
  pill: { alignItems: 'center', backgroundColor: colors.background, borderRadius: radii.full, justifyContent: 'center', minHeight: 44, paddingHorizontal: 16 },
  pillText: { color: colors.text, fontSize: 13, fontWeight: '700' },
});
