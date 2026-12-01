import { useRouter } from 'expo-router';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import { useDiaryFeed, useOnThisDay } from '@/features/diaries/diary-queries';
import type { RecordView } from '@/features/diaries/diary-adapter';
import { FeaturedRecord, MonthHeading, OnThisDayCard, PendingDayCard, RecordTile } from '@/features/diaries/record-album';
import { RepeatCourseButton } from '@/features/schedules/repeat-course';
import { NIGHT_TEXT, NIGHT_TEXT_SHADOW } from '@/features/seasonal/scene-colors';
import { SeasonalHeader } from '@/features/seasonal/seasonal-header';
import { SnowCapped } from '@/features/seasonal/snow-cap';
import { useSeasonalScreen } from '@/features/seasonal/use-seasonal-screen';
import { Snackbar, useSnackbar } from '@/shared/components/snackbar';
import { ErrorState } from '@/shared/components/error-state';
import { LoadingScreen } from '@/shared/components/loading-screen';
import { LoadingIndicator } from '@/shared/components/loading-indicator';
import { EmptyState } from '@/shared/components/empty-state';
import { getApiError } from '@/shared/api/api-error';
import { colors, spacing } from '@/shared/theme';
import { useThemedStyles } from '@/shared/theme-context';
import { seoulDateKey } from '@/shared/utils/date';

/** 앨범의 한 줄. 달 제목, 맨 위 큰 카드, 또는 두 칸짜리 줄이다. */
type AlbumRow =
  | { kind: 'month'; key: string; monthKey: string }
  | { kind: 'featured'; key: string; record: RecordView }
  | { kind: 'pair'; key: string; records: RecordView[] };

/**
 * 남긴 하루들을 앨범 줄로 바꾼다.
 *
 * @param records 최신순 기록(남기기 전 하루는 뺀 것)
 *
 * 가장 최근 하루는 폭을 꽉 채운 큰 카드로, 나머지는 달마다 두 칸씩 묶는다. 두 칸 줄이
 * 달을 넘어가면 다른 달 하루가 한 줄에 섞이므로 달이 바뀌면 줄을 새로 시작한다.
 */
function buildAlbumRows(records: RecordView[]): AlbumRow[] {
  const rows: AlbumRow[] = [];
  let month = '';
  let pair: RecordView[] = [];
  const flush = () => {
    if (pair.length) rows.push({ kind: 'pair', key: `pair-${pair[0].scheduleId}`, records: pair });
    pair = [];
  };
  records.forEach((record, index) => {
    const monthKey = record.dateKey.slice(0, 7);
    if (monthKey !== month) {
      flush();
      month = monthKey;
      rows.push({ kind: 'month', key: `month-${monthKey}`, monthKey });
    }
    if (index === 0) {
      rows.push({ kind: 'featured', key: `featured-${record.scheduleId}`, record });
      return;
    }
    pair.push(record);
    if (pair.length === 2) flush();
  });
  flush();
  return rows;
}

/**
 * 기록 탭. 남긴 하루를 사진 앨범처럼 달마다 보여 준다(2026-11-29 리디자인 시안의 "일기 탭").
 *
 * 위에서부터 남기기 전 하루(기록으로 이어지게), 1년 전 오늘(있을 때만), 달별 앨범 순이다.
 * 목록은 남기기 전 하루까지 한 번에 받아(include_pending) 화면에서 둘로 나눈다. 따로 부르면
 * 같은 하루가 두 번 내려오고, 남기는 순간 두 목록을 함께 갱신해야 한다.
 */
export default function RecordsScreen() {
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const feed = useDiaryFeed({ includePending: true });
  const onThisDay = useOnThisDay();
  // 계절 배경. 카드 밖 글씨만 밤 색으로 바꾸고 카드 안은 그대로 둔다.
  const seasonal = useSeasonalScreen('records');
  const dark = seasonal.onDarkSky;
  const { notice, showSnackbar, dismissSnackbar } = useSnackbar();
  const thisYear = Number(seoulDateKey(new Date().toISOString()).slice(0, 4));

  if (feed.isLoading) return <LoadingScreen message="기록을 불러오고 있어요." />;
  if (feed.isError) return <ErrorState message={getApiError(feed.error).message} onRetry={() => feed.refetch()} />;
  const all = feed.data?.pages.flatMap(page => page.records) ?? [];
  const pending = all.filter(record => record.phase === 'record_pending');
  const kept = all.filter(record => record.phase !== 'record_pending');
  const rows = buildAlbumRows(kept);
  const openDay = (scheduleId: number) => router.push({ pathname: '/schedules/[id]', params: { id: scheduleId } });

  return (
    <View style={[styles.root, seasonal.full && styles.transparent]}>
    {/* 배경 장면은 탭 묶음 뒤에 한 장만 깔려 있다((tabs)/_layout.tsx). 화면은 비워 두어 그 장면을 보인다. */}
    <SafeAreaView edges={['top']} style={[styles.safeArea, seasonal.full && styles.transparent]}>
      <FlatList
        data={rows}
        keyExtractor={row => row.key}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={styles.header}>
            {seasonal.showGreeting && <SeasonalHeader night={dark} onNotice={showSnackbar} />}
            <View style={styles.titleRow}>
              <Text accessibilityRole="header" style={[styles.title, dark && styles.titleNight]}>기록</Text>
              {/* 지난 하루 찾기는 모아보기(검색·기간)로 보낸다. 기록 쪽을 고른 채로 연다. */}
              <Pressable accessibilityRole="button" accessibilityLabel="지난 하루 찾기" onPress={() => router.push({ pathname: '/more/collection', params: { kind: 'records' } })} style={({ pressed }) => [styles.search, pressed && styles.pressed]}>
                <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={dark ? NIGHT_TEXT.strong : colors.text} strokeWidth={1.75} strokeLinecap="round">
                  <Circle cx="11" cy="11" r="6.5" />
                  <Path d="m20 20-4.2-4.2" />
                </Svg>
              </Pressable>
            </View>
            {pending.length > 0 && (
              <SnowCapped show={seasonal.full} night={seasonal.night}>
                <PendingDayCard record={pending[0]} others={pending.length - 1} onPress={() => openDay(pending[0].scheduleId)} />
              </SnowCapped>
            )}
            {onThisDay.data && (
              <SnowCapped show={seasonal.full} night={seasonal.night}>
                <OnThisDayCard
                  record={onThisDay.data}
                  onPress={() => openDay(onThisDay.data!.scheduleId)}
                  action={<RepeatCourseButton variant="pill" source={{ id: onThisDay.data.scheduleId, title: onThisDay.data.title, startAt: onThisDay.data.startAt, endAt: onThisDay.data.endAt }} onNotice={showSnackbar} />}
                />
              </SnowCapped>
            )}
          </View>
        }
        renderItem={({ item }) => {
          if (item.kind === 'month') return <MonthHeading monthKey={item.monthKey} thisYear={thisYear} dark={dark} />;
          if (item.kind === 'featured') {
            return (
              <SnowCapped show={seasonal.full} night={seasonal.night}>
                <View style={[styles.featuredCard, seasonal.full && styles.onScene]}><FeaturedRecord record={item.record} onPress={() => openDay(item.record.scheduleId)} /></View>
              </SnowCapped>
            );
          }
          return (
            <SnowCapped show={seasonal.full} night={seasonal.night}>
              <View style={[styles.pairCard, seasonal.full && styles.onScene]}>
                {item.records.map(record => <RecordTile key={record.scheduleId} record={record} onPress={() => openDay(record.scheduleId)} />)}
                {/* 홀수로 끝난 달은 빈 칸을 두어 마지막 칸이 두 배로 늘어나지 않게 한다. */}
                {item.records.length === 1 && <View style={styles.pairSpacer} />}
              </View>
            </SnowCapped>
          );
        }}
        ListEmptyComponent={
          pending.length === 0 ? (
            <View style={styles.emptyCard}>
              <EmptyState title="아직 남긴 하루가 없어요" description="하루를 보내고 나면 사진 한 장이나 한 줄로 남길 수 있어요." actionLabel="다가오는 하루 보기" onAction={() => router.push('/(tabs)/schedules')} />
            </View>
          ) : null
        }
        onEndReached={() => { if (feed.hasNextPage && !feed.isFetchingNextPage) feed.fetchNextPage(); }}
        onEndReachedThreshold={0.4}
        ListFooterComponent={feed.isFetchingNextPage ? <View style={styles.footer}><LoadingIndicator message="다음 기록을 불러오고 있어요." /></View> : null}
      />
      <Snackbar notice={notice} onDismiss={dismissSnackbar} />
    </SafeAreaView>
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  safeArea: { flex: 1, backgroundColor: colors.background },
  transparent: { backgroundColor: 'transparent' },
  content: { gap: spacing.md, padding: spacing.lg, paddingBottom: 132, paddingTop: spacing.lg },
  header: { gap: spacing.md, marginBottom: spacing.xs },
  titleRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  // 탭 제목 하나만 크게 둔다. 예전의 분홍 아이콘 칸 + 설명 줄은 화면마다 똑같아 템플릿처럼 보였다.
  title: { color: colors.text, fontSize: 34, fontWeight: '700', letterSpacing: -0.8, lineHeight: 42 },
  titleNight: { color: NIGHT_TEXT.strong, ...NIGHT_TEXT_SHADOW },
  search: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  pressed: { opacity: 0.7 },
  // 계절 배경 위에서도 앨범이 읽히도록 줄마다 종이 바탕을 깐다. 평소에는 바탕과 같은 색이라 보이지 않는다.
  featuredCard: { backgroundColor: colors.background, borderRadius: 22 },
  pairCard: { backgroundColor: colors.background, borderRadius: 18, flexDirection: 'row', gap: spacing.sm },
  pairSpacer: { flex: 1 },
  onScene: { padding: spacing.sm },
  emptyCard: { backgroundColor: colors.surface, borderRadius: 22, paddingVertical: spacing.md },
  footer: { alignItems: 'center', paddingVertical: spacing.md },
});
