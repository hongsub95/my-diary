import type { ReactNode } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { NIGHT_TEXT, NIGHT_TEXT_SHADOW } from '@/features/seasonal/scene-colors';
import { colors, memoryFont, radii, spacing, type ThemePalette } from '@/shared/theme';
import { useThemedStyles } from '@/shared/theme-context';
import type { RecordView } from './diary-adapter';

// 기록 탭의 화면 조각들 (2026-11-29 리디자인 시안 "일기 탭"을 옮긴 것).
//
// 원칙: 사진이 주인공이다. 사진이 올 자리에 아이콘 상자를 두지 않고, 사진이 없는 하루는
// 그날의 한 줄을 명조로 크게 쓴 "글자 포스터"로 대신한다. 제목과 한 줄은 명조(memoryFont),
// 날짜와 숫자는 고딕으로 써서 계획 화면과 기억 화면이 글꼴로도 구분되게 한다.

/** 'YYYY-MM-DD' → '11.14' */
export function shortDate(dateKey: string) {
  return `${Number(dateKey.slice(5, 7))}.${Number(dateKey.slice(8, 10))}`;
}

/**
 * 카드 아래 한 줄 정보. 함께 쓴 사람이 있으면 이름을, 없으면 남긴 것의 개수를 보여 준다.
 *
 * @param record 기록 하나
 */
function metaLine(record: RecordView) {
  const parts = [shortDate(record.dateKey)];
  if (record.authorNames.length) parts.push(record.authorNames.join(' · '));
  else if (record.photoCount) parts.push(`사진 ${record.photoCount}장`);
  else if (record.timelineCount) parts.push(`흐름 ${record.timelineCount}개`);
  return parts.join(' · ');
}

/** 사진 위 글자를 읽히게 하는 아래쪽 그림자. 사진 아래 60%만 어둡게 한다. */
function PhotoScrim() {
  return (
    // 크기를 비워 두면 웹에서 기본 300×150으로만 그려 사진 일부만 어두워진다. 부모를 꽉 채우게 준다.
    <Svg pointerEvents="none" width="100%" height="100%" style={StyleSheet.absoluteFill} preserveAspectRatio="none">
      <Defs>
        <LinearGradient id="recordScrim" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0.4" stopColor="#161312" stopOpacity="0" />
          <Stop offset="1" stopColor="#161312" stopOpacity="0.62" />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#recordScrim)" />
    </Svg>
  );
}

/**
 * 사진 없이 남긴 하루의 표지. 그날의 한 줄(없으면 남긴 흐름 수)을 명조로 크게 쓰고 날짜 도장을 찍는다.
 *
 * @param record 기록 하나
 * @param wide 맨 위 큰 카드 자리면 true. 글자를 더 크게 쓴다
 */
export function RecordPoster({ record, wide = false }: { record: RecordView; wide?: boolean }) {
  const styles = useThemedStyles(createStyles);
  const line = record.excerpt ?? (record.timelineCount ? `흐름 ${record.timelineCount}개로 남긴 하루` : record.title);
  return (
    <View style={[styles.poster, wide && styles.posterWide]}>
      {/* 한글을 음절 중간이 아니라 낱말 단위로 줄바꿈한다(iOS). */}
      <Text numberOfLines={wide ? 4 : 5} lineBreakStrategyIOS="hangul-word" style={[styles.posterText, wide && styles.posterTextWide]}>{line}</Text>
      <View style={styles.stamp}><Text style={styles.stampText}>{shortDate(record.dateKey)}</Text></View>
    </View>
  );
}

/**
 * 앨범 칸 하나(2열 격자). 정사각 표지 아래 명조 제목과 한 줄 정보.
 *
 * @param record 기록 하나
 * @param onPress 하루 상세로 간다
 */
export function RecordTile({ record, onPress }: { record: RecordView; onPress: () => void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${record.title}, ${record.dateLabel}`} onPress={onPress} style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
      {record.coverUrl ? (
        <Image source={{ uri: record.coverUrl }} style={styles.tilePhoto} accessibilityIgnoresInvertColors />
      ) : (
        <RecordPoster record={record} />
      )}
      <Text numberOfLines={1} style={styles.tileTitle}>{record.title}</Text>
      <Text numberOfLines={1} style={styles.meta}>{metaLine(record)}</Text>
    </Pressable>
  );
}

/**
 * 가장 최근에 남긴 하루. 화면 폭을 꽉 채우고, 사진이 있으면 사진 위에 제목을 얹는다.
 *
 * @param record 기록 하나
 * @param onPress 하루 상세로 간다
 */
export function FeaturedRecord({ record, onPress }: { record: RecordView; onPress: () => void }) {
  const styles = useThemedStyles(createStyles);
  if (!record.coverUrl) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={`${record.title}, ${record.dateLabel}`} onPress={onPress} style={({ pressed }) => [styles.featured, pressed && styles.pressed]}>
        <RecordPoster record={record} wide />
        <Text style={styles.featuredTitleOnPaper}>{record.title}</Text>
        <Text style={styles.meta}>{metaLine(record)}</Text>
      </Pressable>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${record.title}, ${record.dateLabel}`} onPress={onPress} style={({ pressed }) => [styles.featured, pressed && styles.pressed]}>
      <View style={styles.featuredPhotoBox}>
        <Image source={{ uri: record.coverUrl }} style={StyleSheet.absoluteFill} accessibilityIgnoresInvertColors />
        <PhotoScrim />
        <View style={styles.featuredCopy}>
          <Text numberOfLines={2} style={styles.featuredTitle}>{record.title}</Text>
          <Text style={styles.featuredMeta}>{metaLine(record)}</Text>
        </View>
      </View>
      {record.excerpt ? <Text numberOfLines={2} style={styles.featuredLine}>{record.excerpt}</Text> : null}
    </Pressable>
  );
}

/**
 * 아직 남기지 않은 지난 하루. 진한 잉크 카드로 맨 위에 띄워 기록으로 이어지게 한다.
 *
 * @param record 가장 최근의 남기기 전 하루
 * @param others 그 밖에 남기기 전인 하루 수(불러온 범위 안)
 * @param onPress 하루 상세(기록 쓰기)로 간다
 */
export function PendingDayCard({ record, others, onPress }: { record: RecordView; others: number; onPress: () => void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.pending}>
      <View style={styles.pendingCopy}>
        <Text style={styles.pendingEyebrow}>남기기 전 · {record.dateLabel}{others > 0 ? ` 외 ${others}개` : ''}</Text>
        <Text numberOfLines={2} style={styles.pendingTitle}>{record.title}</Text>
        <Text style={styles.pendingBody}>사진 한 장이나 한 줄이면 충분해요</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`${record.title} 남기기`} onPress={onPress} style={({ pressed }) => [styles.pendingButton, pressed && styles.pressed]}>
        <Text style={styles.pendingButtonText}>남기기</Text>
      </Pressable>
    </View>
  );
}

/**
 * 1년 전 오늘 남긴 하루. 사진이 있으면 사진 위에, 없으면 글자 포스터 위에 띄운다.
 *
 * @param record 작년 오늘의 기록
 * @param onPress 하루 상세로 간다
 * @param action 오른쪽 아래에 얹을 행동(같은 코스로 다시 가기)
 */
export function OnThisDayCard({ record, onPress, action }: { record: RecordView; onPress: () => void; action?: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  const stamp = record.dateKey.replaceAll('-', '.');
  // 카드 전체를 누르는 영역과 [다시 가기]를 형제로 둔다. 버튼 안에 버튼을 넣으면 웹에서
  // 잘못된 HTML이 되고, 화면 읽기 도구도 두 행동을 한 덩어리로 읽는다.
  return (
    <View style={styles.onThisDay}>
      {record.coverUrl ? (
        <>
          <Image source={{ uri: record.coverUrl }} style={StyleSheet.absoluteFill} accessibilityIgnoresInvertColors />
          <PhotoScrim />
        </>
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.onThisDayPaper]} />
      )}
      <Pressable accessibilityRole="button" accessibilityLabel={`1년 전 오늘, ${record.title}`} onPress={onPress} style={({ pressed }) => [StyleSheet.absoluteFill, pressed && styles.pressedVeil]} />
      <View pointerEvents="box-none" style={styles.onThisDayRow}>
        <View pointerEvents="none" style={styles.onThisDayCopy}>
          <Text style={[styles.onThisDayEyebrow, !record.coverUrl && styles.onPaperEyebrow]}>1년 전 오늘 · {stamp}</Text>
          <Text numberOfLines={2} style={[styles.onThisDayTitle, !record.coverUrl && styles.onPaperTitle]}>{record.title}</Text>
        </View>
        {action}
      </View>
    </View>
  );
}

/**
 * 앨범의 달 제목. 올해는 '11월', 지난해부터는 '2025년 11월'.
 *
 * @param monthKey 'YYYY-MM'
 * @param thisYear 올해(서비스 시간대 기준)
 */
export function MonthHeading({ monthKey, thisYear, dark = false }: { monthKey: string; thisYear: number; dark?: boolean }) {
  const styles = useThemedStyles(createStyles);
  const [year, month] = monthKey.split('-').map(Number);
  return <Text accessibilityRole="header" style={[styles.month, dark && styles.monthNight]}>{year === thisYear ? `${month}월` : `${year}년 ${month}월`}</Text>;
}

const createStyles = (palette: ThemePalette) => StyleSheet.create({
  pressed: { opacity: 0.82 },
  pressedVeil: { backgroundColor: 'rgba(22,19,18,0.12)' },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 17 },

  poster: { aspectRatio: 1, backgroundColor: palette.primarySoft, borderRadius: radii.lg, justifyContent: 'center', overflow: 'hidden', padding: spacing.md, width: '100%' },
  posterWide: { aspectRatio: 4 / 3, padding: spacing.lg },
  posterText: { color: colors.text, fontFamily: memoryFont, fontSize: 16, lineHeight: 25 },
  posterTextWide: { fontSize: 22, lineHeight: 33 },
  stamp: { alignItems: 'center', borderColor: palette.primaryDark, borderRadius: 20, borderWidth: 1.5, bottom: 10, height: 40, justifyContent: 'center', position: 'absolute', right: 10, transform: [{ rotate: '-10deg' }], width: 40 },
  stampText: { color: palette.primaryDark, fontSize: 10, fontWeight: '700' },

  tile: { flex: 1, gap: 4 },
  tilePhoto: { aspectRatio: 1, backgroundColor: colors.surfaceMuted, borderRadius: radii.lg, width: '100%' },
  tileTitle: { color: colors.text, fontFamily: memoryFont, fontSize: 15, fontWeight: '700', marginTop: 2 },

  featured: { gap: spacing.sm },
  featuredPhotoBox: { aspectRatio: 4 / 3, backgroundColor: colors.surfaceMuted, borderRadius: radii.card, overflow: 'hidden', width: '100%' },
  featuredCopy: { bottom: spacing.lg, gap: 4, left: spacing.lg, position: 'absolute', right: spacing.lg },
  featuredTitle: { color: '#FFFFFF', fontFamily: memoryFont, fontSize: 24, fontWeight: '700', lineHeight: 31 },
  featuredMeta: { color: '#FFFFFF', fontSize: 12 },
  featuredTitleOnPaper: { color: colors.text, fontFamily: memoryFont, fontSize: 20, fontWeight: '700' },
  featuredLine: { color: colors.text, fontFamily: memoryFont, fontSize: 16, lineHeight: 25, paddingHorizontal: 2 },

  // 진한 잉크 카드. 위 글자 대비: #F4B8C4 9.2:1, #D9D1CB 10:1, 버튼(종이색 위 잉크) 14.6:1
  pending: { alignItems: 'center', backgroundColor: colors.text, borderRadius: radii.card, flexDirection: 'row', gap: spacing.md, padding: spacing.lg },
  pendingCopy: { flex: 1, gap: 3, minWidth: 0 },
  pendingEyebrow: { color: '#F4B8C4', fontSize: 12, fontWeight: '700' },
  pendingTitle: { color: colors.background, fontSize: 18, fontWeight: '700', lineHeight: 24 },
  pendingBody: { color: '#D9D1CB', fontSize: 13 },
  pendingButton: { alignItems: 'center', backgroundColor: colors.background, borderRadius: radii.md, justifyContent: 'center', minHeight: 44, paddingHorizontal: spacing.lg },
  pendingButtonText: { color: colors.text, fontSize: 15, fontWeight: '700' },

  onThisDay: { backgroundColor: colors.surfaceMuted, borderRadius: radii.card, height: 180, justifyContent: 'flex-end', overflow: 'hidden' },
  onThisDayPaper: { backgroundColor: palette.primarySoft },
  onThisDayRow: { alignItems: 'flex-end', flexDirection: 'row', gap: spacing.sm, padding: spacing.lg },
  onThisDayCopy: { flex: 1, gap: 3, minWidth: 0 },
  onThisDayEyebrow: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  onThisDayTitle: { color: '#FFFFFF', fontFamily: memoryFont, fontSize: 22, fontWeight: '700', lineHeight: 29 },
  onPaperEyebrow: { color: palette.primaryDark },
  onPaperTitle: { color: colors.text },

  month: { color: colors.text, fontSize: 22, fontWeight: '700', marginTop: spacing.sm },
  monthNight: { color: NIGHT_TEXT.strong, ...NIGHT_TEXT_SHADOW },
});
