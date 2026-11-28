import AsyncStorage from '@react-native-async-storage/async-storage';
import * as MailComposer from 'expo-mail-composer';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, AppState, KeyboardAvoidingView, Platform, Pressable, SafeAreaView, ScrollView, Share,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { makeSyncCode, syncWithCloud } from './src/cloud';
import { TYPES, buildReport, dateKey, mergeRemote, parseEntry, reportHtml, reportSubject, reportText } from './src/logic';

const ENTRIES_KEY = 'entries.v1'; // entries without `synced` (pre-cloud) are treated as not yet uploaded
const SETTINGS_KEY = 'settings.v1'; // { email, syncCode }
const DELETES_KEY = 'pendingDeletes.v1'; // ids deleted locally, not yet sent to the cloud
const DAY = 24 * 60 * 60 * 1000;

export default function App() {
  const [entries, setEntries] = useState([]);
  const [email, setEmail] = useState('');
  const [syncCode, setSyncCode] = useState('');
  const [codeDraft, setCodeDraft] = useState('');
  const [pendingDeletes, setPendingDeletes] = useState([]);
  const [syncState, setSyncState] = useState('idle'); // idle | syncing | ok | offline
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState('');
  const [type, setType] = useState('auto');
  const [dayOffset, setDayOffset] = useState(0);
  const [inputKey, setInputKey] = useState(0);
  const textRef = useRef('');
  const syncingRef = useRef(false);
  const latest = useRef({ entries, pendingDeletes, syncCode });
  latest.current = { entries, pendingDeletes, syncCode };

  useEffect(() => {
    (async () => {
      try {
        const [e, s, d] = await Promise.all([
          AsyncStorage.getItem(ENTRIES_KEY), AsyncStorage.getItem(SETTINGS_KEY), AsyncStorage.getItem(DELETES_KEY),
        ]);
        if (e) setEntries(JSON.parse(e));
        if (d) setPendingDeletes(JSON.parse(d));
        const settings = s ? JSON.parse(s) : {};
        setEmail(settings.email || '');
        const code = settings.syncCode || makeSyncCode();
        setSyncCode(code);
        setCodeDraft(code);
      } finally {
        setLoaded(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (loaded) AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(entries));
  }, [entries, loaded]);

  useEffect(() => {
    if (loaded) AsyncStorage.setItem(DELETES_KEY, JSON.stringify(pendingDeletes));
  }, [pendingDeletes, loaded]);

  useEffect(() => {
    if (loaded) AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify({ email, syncCode }));
  }, [email, syncCode, loaded]);

  // Offline-first: everything is saved on the phone first; this uploads what is
  // pending and pulls the shared list. Failures just leave items pending.
  const sync = async () => {
    const { entries: cur, pendingDeletes: dels, syncCode: code } = latest.current;
    if (syncingRef.current || !code) return;
    syncingRef.current = true;
    setSyncState('syncing');
    const unsynced = cur.filter((e) => !e.synced);
    try {
      const remote = await syncWithCloud(code, unsynced, dels);
      if (latest.current.syncCode !== code) return; // code changed mid-flight; next sync handles it
      setPendingDeletes((prev) => prev.filter((id) => !dels.includes(id)));
      setEntries((prev) => mergeRemote(prev, remote, latest.current.pendingDeletes.filter((id) => !dels.includes(id))));
      setSyncState('ok');
    } catch {
      setSyncState('offline');
    } finally {
      syncingRef.current = false;
    }
  };

  const unsyncedCount = entries.filter((e) => !e.synced).length + pendingDeletes.length;

  // Pull on start, when the sync code changes, and when the app comes back to the foreground.
  useEffect(() => {
    if (!loaded || !syncCode) return;
    sync();
    const sub = AppState.addEventListener('change', (st) => st === 'active' && sync());
    return () => sub.remove();
  }, [loaded, syncCode]);

  // Push shortly after local changes, then keep retrying while anything is pending
  // (e.g. the phone was offline in the warehouse).
  useEffect(() => {
    if (!loaded || unsyncedCount === 0) return;
    const t = setTimeout(sync, 1500);
    const retry = setInterval(sync, 30000);
    return () => {
      clearTimeout(t);
      clearInterval(retry);
    };
  }, [loaded, entries, pendingDeletes]);

  const applyCode = () => {
    const next = codeDraft.trim().toLowerCase();
    if (next === syncCode) return;
    if (next.length < 8) {
      Alert.alert('코드가 너무 짧습니다', '동기화 코드는 8자 이상이어야 합니다.');
      setCodeDraft(syncCode);
      return;
    }
    Alert.alert('동기화 코드 변경', '이 폰의 기록을 새 코드의 기록과 합칩니다. 바꿀까요?', [
      { text: '취소', style: 'cancel', onPress: () => setCodeDraft(syncCode) },
      {
        text: '바꾸기',
        onPress: () => {
          // Re-upload everything under the new code so nothing is lost in the switch.
          setEntries((prev) => prev.map((e) => ({ ...e, synced: false })));
          setPendingDeletes([]);
          setSyncCode(next);
        },
      },
    ]);
  };

  const day = dateKey(Date.now() - dayOffset * DAY);
  const report = useMemo(() => buildReport(entries, day), [entries, day]);
  const preview = text.trim() ? parseEntry(text, type) : null;

  // The entry input is uncontrolled (no `value` prop) so fast typing on a slow
  // device never races the JS thread; textRef holds the latest text.
  const add = () => {
    const current = textRef.current;
    if (!current.trim()) return;
    const ts = dayOffset === 0 ? Date.now() : new Date(`${day}T12:00:00`).getTime();
    setEntries((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, ts, ...parseEntry(current, type) }]);
    // Remounting via a new key is the reliable way to empty an uncontrolled input.
    setInputKey((k) => k + 1);
    textRef.current = '';
    setText('');
    setType('auto');
  };

  const remove = (id) =>
    Alert.alert('기록 삭제', '이 기록을 삭제할까요?', [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: () => {
          setEntries((prev) => prev.filter((e) => e.id !== id));
          // Always queue: the entry may be mid-upload even if not marked synced yet.
          setPendingDeletes((prev) => [...prev, id]);
        },
      },
    ]);

  const send = async () => {
    if (!report.list.length) {
      Alert.alert('보낼 내용 없음', `${day}에 입력된 기록이 없습니다.`);
      return;
    }
    const subject = reportSubject(report);
    if (await MailComposer.isAvailableAsync()) {
      await MailComposer.composeAsync({
        recipients: email.trim() ? [email.trim()] : [],
        subject,
        body: reportHtml(report),
        isHtml: true,
      });
    } else {
      // No mail app configured (e.g. a bare emulator): fall back to the share sheet.
      await Share.share({ title: subject, message: `${subject}\n\n${reportText(report)}` });
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
          <Text style={s.title}>일일 재고 보고</Text>
          <Pressable accessibilityLabel="sync-status" onPress={sync}>
            <Text style={[s.sync, syncState === 'offline' && s.syncWarn]}>
              {syncState === 'syncing'
                ? '☁ 저장 중…'
                : unsyncedCount > 0
                  ? `☁ 올릴 기록 ${unsyncedCount}건 · 인터넷 연결되면 자동 저장 (눌러서 다시 시도)`
                  : syncState === 'ok'
                    ? '☁ 클라우드에 저장됨'
                    : syncState === 'offline'
                      ? '☁ 인터넷 연결 없음 · 눌러서 다시 시도'
                      : '☁ 클라우드 확인 중'}
            </Text>
          </Pressable>

          <View style={s.dayRow}>
            <Pressable accessibilityLabel="prev-day" style={s.dayBtn} onPress={() => setDayOffset(dayOffset + 1)}>
              <Text style={s.dayBtnText}>‹</Text>
            </Pressable>
            <Text style={s.day}>{day}{dayOffset === 0 ? ' (오늘)' : ''}</Text>
            <Pressable
              accessibilityLabel="next-day"
              style={[s.dayBtn, dayOffset === 0 && s.disabled]}
              disabled={dayOffset === 0}
              onPress={() => setDayOffset(dayOffset - 1)}>
              <Text style={s.dayBtnText}>›</Text>
            </Pressable>
          </View>

          <View style={s.card}>
            <View style={s.chips}>
              {['auto', 'in', 'out', 'stock', 'memo'].map((k) => (
                <Pressable
                  key={k}
                  accessibilityLabel={`type-${k}`}
                  onPress={() => setType(k)}
                  style={[s.chip, type === k && { backgroundColor: k === 'auto' ? '#111827' : TYPES[k].color }]}>
                  <Text style={[s.chipText, type === k && { color: '#fff' }]}>{k === 'auto' ? '자동' : TYPES[k].label}</Text>
                </Pressable>
              ))}
            </View>
            <View style={s.inputRow}>
              <TextInput
                accessibilityLabel="entry-input"
                key={inputKey}
                autoFocus={inputKey > 0}
                style={s.input}
                onChangeText={(t) => {
                  textRef.current = t;
                  setText(t);
                }}
                onSubmitEditing={add}
                blurOnSubmit={false}
                returnKeyType="done"
                placeholder="예: 입고 사과 10박스 #거래처A"
              />
              <Pressable accessibilityLabel="add" style={s.addBtn} onPress={add}>
                <Text style={s.addText}>추가</Text>
              </Pressable>
            </View>
            {preview && (
              <Text style={s.hint}>
                → [{TYPES[preview.type].label}] {preview.item || preview.text}
                {preview.qty != null ? ` ${preview.qty}${preview.unit}` : ''}
              </Text>
            )}
          </View>

          <View style={s.card}>
            <Text style={s.h2}>요약</Text>
            <Text style={s.muted}>
              총 {report.totals.entries}건 · 입고 {report.totals.in} · 출고 {report.totals.out}
            </Text>
            {report.rows.length > 0 && (
              <View style={s.table}>
                <View style={[s.tr, s.th]}>
                  <Text style={[s.td, s.tdItem, s.bold]}>품목</Text>
                  <Text style={[s.td, s.bold]}>입고</Text>
                  <Text style={[s.td, s.bold]}>출고</Text>
                  <Text style={[s.td, s.bold]}>재고</Text>
                </View>
                {report.rows.map((r) => (
                  <View key={r.item} style={s.tr}>
                    <Text style={[s.td, s.tdItem]}>{r.item}</Text>
                    <Text style={[s.td, { color: TYPES.in.color }]}>{r.in ? `+${r.in}` : '-'}</Text>
                    <Text style={[s.td, { color: TYPES.out.color }]}>{r.out ? `-${r.out}` : '-'}</Text>
                    <Text style={[s.td, s.bold]}>{r.stock == null ? '-' : `${r.stock}${r.unit}`}</Text>
                  </View>
                ))}
              </View>
            )}
            {report.tags.length > 0 && (
              <Text style={s.tags}>{report.tags.map(([t, n]) => `#${t}(${n})`).join('  ')}</Text>
            )}
          </View>

          <View style={s.card}>
            <Text style={s.h2}>기록 ({report.list.length})</Text>
            {report.list.length === 0 && <Text style={s.muted}>아직 기록이 없습니다.</Text>}
            {[...report.list].reverse().map((e) => (
              <Pressable key={e.id} onLongPress={() => remove(e.id)} style={s.entry}>
                <Text style={[s.badge, { backgroundColor: TYPES[e.type].color }]}>{TYPES[e.type].label}</Text>
                <Text style={s.entryText}>{e.text}</Text>
                <Text style={s.time}>{new Date(e.ts).toTimeString().slice(0, 5)}</Text>
              </Pressable>
            ))}
            {report.list.length > 0 && <Text style={s.hintSmall}>길게 누르면 삭제</Text>}
          </View>

          <View style={s.card}>
            <Text style={s.h2}>받는 메일</Text>
            <TextInput
              accessibilityLabel="email-input"
              style={s.input}
              value={email}
              onChangeText={setEmail}
              placeholder="name@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          <View style={s.card}>
            <Text style={s.h2}>동기화 코드</Text>
            <Text style={s.muted}>
              기록은 이 코드로 클라우드에 저장됩니다. 새 폰이나 다른 직원 폰에 같은 코드를 넣으면 같은 기록을 함께 봅니다.
            </Text>
            <TextInput
              accessibilityLabel="sync-code-input"
              style={s.input}
              value={codeDraft}
              onChangeText={setCodeDraft}
              onEndEditing={applyCode}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
        </ScrollView>

        <Pressable accessibilityLabel="send-report" style={s.send} onPress={send}>
          <Text style={s.sendText}>📧 {day} 일일보고 메일 보내기</Text>
        </Pressable>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f3f4f6', paddingTop: Platform.OS === 'android' ? 32 : 0 },
  scroll: { padding: 16, gap: 12, paddingBottom: 32 },
  title: { fontSize: 24, fontWeight: '700', color: '#111827' },
  sync: { fontSize: 14, color: '#16a34a' },
  syncWarn: { color: '#b45309' },
  dayRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dayBtn: { width: 44, height: 36, borderRadius: 8, backgroundColor: '#e5e7eb', alignItems: 'center', justifyContent: 'center' },
  dayBtnText: { fontSize: 22, color: '#111827' },
  disabled: { opacity: 0.3 },
  day: { fontSize: 16, fontWeight: '600', color: '#111827' },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 14, gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, backgroundColor: '#f3f4f6' },
  chipText: { fontSize: 14, color: '#374151', fontWeight: '600' },
  inputRow: { flexDirection: 'row', gap: 8 },
  input: { flex: 1, borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, backgroundColor: '#fff' },
  addBtn: { backgroundColor: '#111827', borderRadius: 8, paddingHorizontal: 18, justifyContent: 'center' },
  addText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  hint: { color: '#4b5563', fontSize: 13 },
  hintSmall: { color: '#9ca3af', fontSize: 12 },
  h2: { fontSize: 17, fontWeight: '700', color: '#111827' },
  muted: { color: '#6b7280' },
  bold: { fontWeight: '700' },
  table: { borderTopWidth: 1, borderColor: '#e5e7eb' },
  tr: { flexDirection: 'row', borderBottomWidth: 1, borderColor: '#e5e7eb', paddingVertical: 8 },
  th: { backgroundColor: '#f9fafb' },
  td: { flex: 1, textAlign: 'center', color: '#111827' },
  tdItem: { flex: 1.6, textAlign: 'left', paddingLeft: 6 },
  tags: { color: '#2563eb' },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  badge: { color: '#fff', fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, overflow: 'hidden' },
  entryText: { flex: 1, color: '#111827' },
  time: { color: '#9ca3af', fontSize: 12 },
  send: { margin: 16, marginTop: 0, backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 16, alignItems: 'center' },
  sendText: { color: '#fff', fontSize: 17, fontWeight: '700' },
});
