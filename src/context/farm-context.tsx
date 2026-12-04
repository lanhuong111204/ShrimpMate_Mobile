import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Alert } from 'react-native';
import { AppConfig } from '@/constants/config';
import { Storage } from '@/utils/storage';
import { useAuth } from '@/context/auth-context';
import { farmPondService } from '@/api/services/farm-pond.service';
import { pondService } from '@/api/services/pond.service';
import { alertService } from '@/api/services/alert.service';
import {
  DeviceStatusSocketPayload,
  FeederStatusSocketPayload,
  FeedingCompletedSocketPayload,
  socketService,
  TelemetrySocketPayload,
} from '@/api/socket.service';
import { CreateFarmRequest, Farm } from '@/types/farm';
import { CreatePondRequest, Pond } from '@/types/pond';
import { TelemetryReading } from '@/types/telemetry';
import {
  AiRecommendation,
  PredictFeedOverrideDto,
  PredictFeedResponse,
  PredictedTrendsResponse,
} from '@/types/ai';
import { FeedingRecord, FeedingSchedule, FeedingSource, FeedingStatus } from '@/types/feeding';
import { EvaluateSafetyResponse } from '@/types/safety-rule';
import { Device, DeviceMode, DeviceStatus } from '@/types/device';
import { AlertItem, AlertSummary } from '@/types/alert';
import {
  getDispensedAmountKg,
  getLocalDateKey,
  isDispensedFeedingRecord,
  isScheduledForDay,
  summarizeTodayFeeding,
  TodayFeedingSummary,
  toNumOrNull,
} from '@/utils/feeding-metrics';

export interface FarmInfo {
  farmerName: string;
  farmName: string;
  location: string;
  salinity?: number; // ‰
  tideInfo?: string;
  pondScale?: '1-3' | '4-8' | '8+';
  selectedPond: string;
  waterTemp?: number; // °C
  dissolvedOxygen?: number; // mg/L
  ph?: number;
  nh3?: number; // mg/L
  turbidity?: number; // NTU
  measuredAt?: string;
}

export interface FeedingMeal {
  id: string;
  time: string;
  name: string;
  period: 'Sáng' | 'Trưa' | 'Chiều' | 'Tối';
  status: 'completed' | 'active' | 'ai_suggested' | 'pending';
  feedType: string;
  targetKg: number;
  dispensedKg: number;
  speedKgPerMin?: number;
  estRemainingMinutes?: number;
  progressPercent?: number;
  notes?: string;
  aiSuggestedKg?: number;
  isAiAccepted?: boolean;
}

export interface InventoryItem {
  id: string;
  name: string;
  category: 'feed' | 'water' | 'probiotics' | 'nutrition' | 'minerals';
  spec: string;
  subtitle: string;
  stockCount: number;
  unit: string;
  totalKgOrL?: number;
  stockStatus?: 'low' | 'normal' | 'good';
}

export interface QuickFeedResult {
  success: boolean;
  evaluation: EvaluateSafetyResponse;
  record?: FeedingRecord;
  errorMessage?: string;
  isSafetyBlocked?: boolean;
}

interface FarmContextType {
  // 1. Trạng thái Farm & Pond được phân công (UC020, UC021)
  farms: Farm[];
  selectedFarm: Farm | null;
  ponds: Pond[];
  selectedPond: Pond | null;
  isLoadingFarms: boolean;
  isLoadingPonds: boolean;
  farmError: string | null;
  selectFarm: (farmId: string) => Promise<void>;
  selectPond: (pondId: string) => void;
  refreshFarmsAndPonds: () => Promise<void>;
  createFarm: (data: CreateFarmRequest) => Promise<Farm>;
  createPond: (data: CreatePondRequest) => Promise<Pond>;

  // 2. Dữ liệu thời gian thực của Ao đang chọn (Telemetry 6 Gauges, AI, Devices, Alerts)
  latestTelemetry: TelemetryReading | null;
  latestAiRecommendation: AiRecommendation | null;
  predictedTrends: PredictedTrendsResponse | null;
  pondDevices: Device[];
  feederDevice: Device | null;
  feedingSchedules: FeedingSchedule[];
  feedingRecords: FeedingRecord[];
  lastSafetyEvaluation: EvaluateSafetyResponse | null;
  alerts: AlertItem[];
  alertSummary: AlertSummary | null;
  isRefreshingPondData: boolean;
  refreshPondOperationalData: () => Promise<void>;

  // 3. Các hành động nghiệp vụ bờ ao chuẩn Backend API
  evaluateSafetyBeforeFeed: (requestedAmountKg: number) => Promise<EvaluateSafetyResponse>;
  triggerQuickFeed: (
    requestedAmountKg: number,
    source?: FeedingSource,
    scheduleId?: string,
    note?: string
  ) => Promise<QuickFeedResult>;
  requestAiFeedPrediction: (
    overrideDto?: PredictFeedOverrideDto
  ) => Promise<PredictFeedResponse | null>;
  acknowledgeAlert: (alertId: string) => Promise<void>;
  resolveAlert: (alertId: string) => Promise<void>;

  // 4. Dữ liệu & hàm tương thích UI
  farmInfo: FarmInfo;
  updateFarmInfo: (info: Partial<FarmInfo>) => void;
  feedMeals: FeedingMeal[];
  updateFeedMeal: (id: string, updates: Partial<FeedingMeal>) => void;
  addExtraMeal: (kg: number, note: string) => Promise<void>;
  dispensedKg: number;
  targetKg: number;
  todayFedKg: number;
  todayTargetKg: number;
  todayRemainingKg: number;
  dispensedSessionsToday: number;
  runningSessionsToday: number;
  enabledSchedulesTodayCount: number;
  feederPaused: boolean;
  feederRadius: '3m' | '6m' | '9m';
  hopperKg: number | null;
  maxHopperKg: number;
  isEmergencyStopped: boolean;
  liveFeedingProgress: {
    progressPercent?: number;
    rpm?: number;
    actualAmountKg?: number;
    requestedAmountKg?: number;
  } | null;
  toggleFeederPause: () => Promise<void>;
  addFeederKg: (kg: number) => Promise<void>;
  setFeederRadius: (r: '3m' | '6m' | '9m') => void;
  triggerEmergencyStop: () => Promise<void>;
  resetEmergencyStop: () => Promise<void>;
  inventory: InventoryItem[];
  dispenseFeedBag: (itemId: string, kg?: number) => void;
  addInventoryItem: (item: Omit<InventoryItem, 'id'>) => void;
}

const initialFarmInfo: FarmInfo = {
  farmerName: '',
  farmName: '',
  location: '',
  selectedPond: '',
};

function getPeriodFromTime(timeOfDay: string): 'Sáng' | 'Trưa' | 'Chiều' | 'Tối' {
  const hour = parseInt(timeOfDay.split(':')[0] || '8', 10);
  if (hour < 10) return 'Sáng';
  if (hour < 14) return 'Trưa';
  if (hour < 18) return 'Chiều';
  return 'Tối';
}

function buildFeedMealsForToday(
  schedules: FeedingSchedule[],
  records: FeedingRecord[],
  aiRec: AiRecommendation | null
): FeedingMeal[] {
  const today = new Date();
  const todayKey = getLocalDateKey(today);
  const todayDay = today.getDay();

  const todayRecords = records
    .filter((r) => Boolean(r.startedAt) && getLocalDateKey(r.startedAt) === todayKey)
    .sort(
      (a, b) =>
        new Date(b.startedAt || 0).getTime() - new Date(a.startedAt || 0).getTime()
    );

  const sortedSchedules = [...schedules].sort((a, b) =>
    String(a.timeOfDay || '').localeCompare(String(b.timeOfDay || ''))
  );

  const scheduledMeals: FeedingMeal[] = sortedSchedules.map((sch, idx) => {
    const schRecords = todayRecords.filter((r) => r.scheduleId === sch.id);
    const isRunning = schRecords.some((r) => r.status === 'running');
    const isDone = !isRunning && schRecords.some((r) => isDispensedFeedingRecord(r));
    const dispensedKg = Number(
      schRecords.reduce((sum, r) => sum + getDispensedAmountKg(r), 0).toFixed(2)
    );
    const period = getPeriodFromTime(sch.timeOfDay);
    const scheduledToday = isScheduledForDay(sch, todayDay);
    const isAiSlot = scheduledToday && (idx === sortedSchedules.length - 2 || period === 'Chiều');

    return {
      id: sch.id,
      time: String(sch.timeOfDay || '').slice(0, 5),
      name: sch.name || `Cữ ${idx + 1} (${period})`,
      period,
      status: isRunning
        ? 'active'
        : isDone
        ? 'completed'
        : isAiSlot && aiRec
        ? 'ai_suggested'
        : 'pending',
      feedType: 'Cám số 2 hạt nổi (Grobest)',
      targetKg: Number(sch.feedAmountKg) || 0,
      dispensedKg,
      speedKgPerMin:
        sch.spreadRateKgPerMinute !== undefined
          ? Number(sch.spreadRateKgPerMinute) || 0
          : undefined,
      aiSuggestedKg: isAiSlot && aiRec ? Number(aiRec.predictedFeedAmountKg) || 0 : undefined,
      notes:
        schRecords[0]?.safetyReason ||
        (!sch.isEnabled
          ? 'Tạm ngưng'
          : !scheduledToday
          ? 'Không chạy hôm nay'
          : 'Lịch tự động đang bật'),
    };
  });

  const adhocMeals: FeedingMeal[] = todayRecords
    .filter((r) => !r.scheduleId && (isDispensedFeedingRecord(r) || r.status === 'running'))
    .map((r) => {
      const startDate = new Date(r.startedAt);
      const hh = String(startDate.getHours()).padStart(2, '0');
      const mm = String(startDate.getMinutes()).padStart(2, '0');
      const timeStr = Number.isNaN(startDate.getTime()) ? '--:--' : `${hh}:${mm}`;
      const period = getPeriodFromTime(timeStr);
      const isRunning = r.status === 'running';
      const dispensedKg = getDispensedAmountKg(r);

      return {
        id: r.id,
        time: timeStr,
        name: r.source === 'ai' ? 'Cữ Cho Ăn AI' : 'Cữ Cho Ăn Thủ Công',
        period,
        status: isRunning ? 'active' : 'completed',
        feedType: r.source === 'ai' ? 'Đề xuất AI' : 'Cho ăn thủ công',
        targetKg: Number(r.requestedAmountKg) || 0,
        dispensedKg,
        notes: r.safetyReason || 'Cho ăn bổ sung trong ngày',
      };
    });

  return [...adhocMeals, ...scheduledMeals];
}

function computeAlertSummaryFromList(items: AlertItem[]): AlertSummary {
  const open = items.filter((a) => !a.status || a.status === 'open').length;
  const acknowledged = items.filter((a) => a.status === 'acknowledged').length;
  const resolved = items.filter((a) => a.status === 'resolved').length;
  const critical = items.filter(
    (a) => (a.severity === 3 || a.severity === 'critical') && a.status !== 'resolved'
  ).length;
  const warning = items.filter(
    (a) => (a.severity === 2 || a.severity === 'warning') && a.status !== 'resolved'
  ).length;
  const monitoring = items.filter(
    (a) =>
      (a.severity === 1 || a.severity === 'monitoring' || a.severity === 'info') &&
      a.status !== 'resolved'
  ).length;

  return {
    total: items.length,
    open,
    acknowledged,
    resolved,
    bySeverity: {
      critical,
      warning,
      monitoring,
    },
  };
}

const FarmContext = createContext<FarmContextType | undefined>(undefined);

export function FarmProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isOfflineMode, user } = useAuth();

  // Trạng thái Farm & Pond động từ Backend
  const [farms, setFarms] = useState<Farm[]>([]);
  const [selectedFarm, setSelectedFarm] = useState<Farm | null>(null);
  const [ponds, setPonds] = useState<Pond[]>([]);
  const [selectedPond, setSelectedPond] = useState<Pond | null>(null);
  const [isLoadingFarms, setIsLoadingFarms] = useState<boolean>(true);
  const [isLoadingPonds, setIsLoadingPonds] = useState<boolean>(false);
  const [farmError, setFarmError] = useState<string | null>(null);

  // Trạng thái vận hành thực tế theo ao đang chọn
  const [latestTelemetry, setLatestTelemetry] = useState<TelemetryReading | null>(null);
  const [latestAiRecommendation, setLatestAiRecommendation] = useState<AiRecommendation | null>(
    null
  );
  const [predictedTrends, setPredictedTrends] = useState<PredictedTrendsResponse | null>(null);
  const [pondDevices, setPondDevices] = useState<Device[]>([]);
  const [feedingSchedules, setFeedingSchedules] = useState<FeedingSchedule[]>([]);
  const [feedingRecords, setFeedingRecords] = useState<FeedingRecord[]>([]);
  const [lastSafetyEvaluation, setLastSafetyEvaluation] = useState<EvaluateSafetyResponse | null>(
    null
  );
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [alertSummary, setAlertSummary] = useState<AlertSummary | null>(null);
  const [isRefreshingPondData, setIsRefreshingPondData] = useState<boolean>(false);

  // Trạng thái bảo lưu tương thích UI
  const [farmInfo, setFarmInfo] = useState<FarmInfo>(initialFarmInfo);
  const [feedMeals, setFeedMeals] = useState<FeedingMeal[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [dispensedKg, setDispensedKg] = useState<number>(0);
  const [targetKg, setTargetKg] = useState<number>(0);
  const [todayFedKg, setTodayFedKg] = useState<number>(0);
  const [todayTargetKg, setTodayTargetKg] = useState<number>(0);
  const [todayRemainingKg, setTodayRemainingKg] = useState<number>(0);
  const [dispensedSessionsToday, setDispensedSessionsToday] = useState<number>(0);
  const [runningSessionsToday, setRunningSessionsToday] = useState<number>(0);
  const [enabledSchedulesTodayCount, setEnabledSchedulesTodayCount] = useState<number>(0);
  const [feederPaused, setFeederPaused] = useState<boolean>(false);
  const [feederRadius, setFeederRadius] = useState<'3m' | '6m' | '9m'>('6m');
  const [hopperKg, setHopperKg] = useState<number | null>(null);
  const [maxHopperKg, setMaxHopperKg] = useState<number>(70);
  const [isEmergencyStopped, setIsEmergencyStopped] = useState<boolean>(false);
  const [liveFeedingProgress, setLiveFeedingProgress] = useState<{
    progressPercent?: number;
    rpm?: number;
    actualAmountKg?: number;
    requestedAmountKg?: number;
  } | null>(null);

  // Refs chống race condition và stale closure cho WebSocket
  const fetchSeqRef = useRef(0);
  const selectedPondIdRef = useRef<string | null>(null);
  const pondDevicesRef = useRef<Device[]>([]);
  const latestTelemetryRef = useRef<TelemetryReading | null>(null);
  const alertsRef = useRef<AlertItem[]>([]);
  const dispensedKgRef = useRef<number>(0);
  const feedingSchedulesRef = useRef<FeedingSchedule[]>([]);
  const feedingRecordsRef = useRef<FeedingRecord[]>([]);
  const latestAiRecommendationRef = useRef<AiRecommendation | null>(null);
  const feederDeviceRef = useRef<Device | null>(null);
  const hopperKgRef = useRef<number | null>(null);
  const maxHopperKgRef = useRef<number>(70);
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  const seenAlertEventKeysRef = useRef<Set<string>>(new Set());
  const seenCompletedIdsRef = useRef<Set<string>>(new Set());

  const feederDevice: Device | null = useMemo(
    () => pondDevices.find((d) => d.type === 'feeder') || null,
    [pondDevices]
  );

  useEffect(() => {
    selectedPondIdRef.current = selectedPond?.id ?? null;
  }, [selectedPond?.id]);

  useEffect(() => {
    pondDevicesRef.current = pondDevices;
  }, [pondDevices]);

  useEffect(() => {
    latestTelemetryRef.current = latestTelemetry;
  }, [latestTelemetry]);

  useEffect(() => {
    alertsRef.current = alerts;
  }, [alerts]);

  useEffect(() => {
    dispensedKgRef.current = dispensedKg;
  }, [dispensedKg]);

  useEffect(() => {
    feedingSchedulesRef.current = feedingSchedules;
  }, [feedingSchedules]);

  useEffect(() => {
    feedingRecordsRef.current = feedingRecords;
  }, [feedingRecords]);

  useEffect(() => {
    latestAiRecommendationRef.current = latestAiRecommendation;
  }, [latestAiRecommendation]);

  useEffect(() => {
    feederDeviceRef.current = feederDevice;
  }, [feederDevice]);

  useEffect(() => {
    hopperKgRef.current = hopperKg;
  }, [hopperKg]);

  useEffect(() => {
    maxHopperKgRef.current = maxHopperKg;
  }, [maxHopperKg]);

  const applyDailyFeedingSummary = useCallback((summary: TodayFeedingSummary) => {
    dispensedKgRef.current = summary.totalFedTodayKg;
    setDispensedKg(summary.totalFedTodayKg);
    setTargetKg(summary.targetTodayKg);
    setTodayFedKg(summary.totalFedTodayKg);
    setTodayTargetKg(summary.targetTodayKg);
    setTodayRemainingKg(summary.remainingTargetTodayKg);
    setDispensedSessionsToday(summary.dispensedSessionsToday);
    setRunningSessionsToday(summary.runningSessionsToday);
    setEnabledSchedulesTodayCount(summary.enabledSchedulesTodayCount);
  }, []);

  const clearPondOperationalState = useCallback(() => {
    fetchSeqRef.current += 1;
    latestTelemetryRef.current = null;
    alertsRef.current = [];
    dispensedKgRef.current = 0;
    feedingSchedulesRef.current = [];
    feedingRecordsRef.current = [];
    latestAiRecommendationRef.current = null;
    setLatestTelemetry(null);
    setLatestAiRecommendation(null);
    setPredictedTrends(null);
    setPondDevices([]);
    setFeedingSchedules([]);
    setFeedingRecords([]);
    setFeedMeals([]);
    setLastSafetyEvaluation(null);
    setAlerts([]);
    setAlertSummary(null);
    setDispensedKg(0);
    setTargetKg(0);
    setTodayFedKg(0);
    setTodayTargetKg(0);
    setTodayRemainingKg(0);
    setDispensedSessionsToday(0);
    setRunningSessionsToday(0);
    setEnabledSchedulesTodayCount(0);
    hopperKgRef.current = null;
    maxHopperKgRef.current = 70;
    setHopperKg(null);
    setMaxHopperKg(70);
    setFeederPaused(false);
    setIsEmergencyStopped(false);
    setLiveFeedingProgress(null);
  }, []);

  /**
   * Nạp toàn bộ dữ liệu vận hành thời gian thực cho một Ao nuôi cụ thể
   */
  const loadPondOperationalData = useCallback(
    async (pondId: string, options?: { silent?: boolean }) => {
      if (!pondId) return;
      const seq = ++fetchSeqRef.current;
      if (!options?.silent) {
        setIsRefreshingPondData(true);
      }

      try {
        const [
          telemetry,
          aiRec,
          trends,
          devices,
          schedules,
          records,
          beSummary,
          pondAlerts,
          summary,
        ] = await Promise.all([
          pondService.getLatestTelemetry(pondId),
          pondService.getLatestAiRecommendation(pondId),
          pondService.getPredictedTrends(pondId).catch(() => null),
          pondService.getDevicesByPond(pondId),
          pondService.getFeedingSchedules(pondId),
          pondService.getFeedingRecords(pondId),
          pondService.getTodayFeedingSummary(pondId).catch(() => null),
          alertService.getPondAlerts(pondId),
          alertService.getAlertSummary(pondId),
        ]);

        // Race condition guard: bỏ qua kết quả cũ nếu người dùng đã chuyển ao khác
        if (seq !== fetchSeqRef.current) return;

        // 1. Cập nhật Telemetry 6 chỉ số
        latestTelemetryRef.current = telemetry;
        setLatestTelemetry(telemetry);
        if (telemetry) {
          setFarmInfo((prev) => ({
            ...prev,
            waterTemp: telemetry.temperatureC ?? undefined,
            dissolvedOxygen: telemetry.dissolvedOxygenMgL ?? undefined,
            ph: telemetry.ph ?? undefined,
            salinity: telemetry.salinityPpt ?? undefined,
            nh3: telemetry.ammoniaMgL ?? undefined,
            turbidity: telemetry.turbidityNtu ?? undefined,
            measuredAt: telemetry.measuredAt,
          }));
        } else {
          setFarmInfo((prev) => ({
            ...prev,
            waterTemp: undefined,
            dissolvedOxygen: undefined,
            ph: undefined,
            salinity: undefined,
            nh3: undefined,
            turbidity: undefined,
            measuredAt: undefined,
          }));
        }

        // 2. Cập nhật Khuyến nghị AI & Xu hướng DO
        latestAiRecommendationRef.current = aiRec;
        setLatestAiRecommendation(aiRec);
        setPredictedTrends(trends);

        // 3. Cập nhật Thiết bị IoT, Hopper & trạng thái Emergency Stop
        setPondDevices(devices);
        const feeder = devices.find((d) => d.type === 'feeder');
        if (feeder) {
          setIsEmergencyStopped(feeder.mode === 'emergency_stop');
          setFeederPaused(feeder.mode === 'manual' || feeder.mode === 'emergency_stop');
          const resolvedMaxHopper =
            toNumOrNull(feeder.metadata?.maxHopperKg ?? feeder.metadata?.hopperCapacityKg) ?? 70;
          maxHopperKgRef.current = resolvedMaxHopper;
          setMaxHopperKg(resolvedMaxHopper);
          const parsedHopper = toNumOrNull(feeder.metadata?.hopperKg);
          const resolvedHopper =
            parsedHopper !== null ? Math.min(resolvedMaxHopper, Math.max(0, parsedHopper)) : null;
          hopperKgRef.current = resolvedHopper;
          setHopperKg(resolvedHopper);
        } else {
          setIsEmergencyStopped(false);
          setFeederPaused(false);
          maxHopperKgRef.current = 70;
          setMaxHopperKg(70);
          hopperKgRef.current = null;
          setHopperKg(null);
        }

        // 4. Cập nhật Lịch ăn & Nhật ký cho ăn theo quy tắc chuẩn
        feedingSchedulesRef.current = schedules;
        feedingRecordsRef.current = records;
        setFeedingSchedules(schedules);
        setFeedingRecords(records);

        setFeedMeals(buildFeedMealsForToday(schedules, records, aiRec));

        const dailySummary =
          beSummary && typeof beSummary.totalFedTodayKg === 'number'
            ? beSummary
            : summarizeTodayFeeding(schedules, records);
        applyDailyFeedingSummary(dailySummary);

        // 5. Cảnh báo (ghi nhận ID đã tải để deduplicate sự kiện WebSocket)
        pondAlerts.forEach((a) => {
          if (a.id) {
            seenAlertIdsRef.current.add(a.id);
            seenAlertEventKeysRef.current.add(`${a.id}:${a.status ?? 'open'}`);
          }
        });
        alertsRef.current = pondAlerts;
        setAlerts(pondAlerts);
        setAlertSummary(summary);

        // 6. Đánh giá trước Safety Rule nếu có chỉ số nước
        if (telemetry) {
          try {
            const safetyEval = await pondService.evaluateSafetyBeforeFeed(
              pondId,
              {
                ...(feeder?.id ? { deviceId: feeder.id } : {}),
                requestedAmountKg: 15.0,
              },
              telemetry
            );
            if (seq !== fetchSeqRef.current) return;
            setLastSafetyEvaluation(safetyEval);
          } catch {
            if (seq !== fetchSeqRef.current) return;
            setLastSafetyEvaluation(null);
          }
        } else {
          setLastSafetyEvaluation(null);
        }
      } finally {
        if (seq === fetchSeqRef.current && !options?.silent) {
          setIsRefreshingPondData(false);
        }
      }
    },
    [applyDailyFeedingSummary]
  );

  /**
   * Tải toàn bộ danh sách Farms và Ponds khi người dùng đăng nhập
   */
  const loadFarmsAndPonds = useCallback(async () => {
    if (!isAuthenticated) {
      setFarms([]);
      setSelectedFarm(null);
      setPonds([]);
      setSelectedPond(null);
      clearPondOperationalState();
      setIsLoadingFarms(false);
      setIsLoadingPonds(false);
      return;
    }

    setIsLoadingFarms(true);
    setFarmError(null);
    try {
      const farmsList = await farmPondService.getFarms(undefined, user?.id);
      setFarms(farmsList);

      if (farmsList.length > 0) {
        const savedFarmId = await farmPondService.getSelectedFarmId();
        const currentFarm = farmsList.find((f) => f.id === savedFarmId) || farmsList[0];
        setSelectedFarm(currentFarm);
        await farmPondService.setSelectedFarmId(currentFarm.id);

        setIsLoadingPonds(true);
        try {
          const pondsList = await farmPondService.getPondsByFarm(
            currentFarm.id,
            undefined,
            user?.id
          );
          setPonds(pondsList);

          if (pondsList.length > 0) {
            const savedPondId = await farmPondService.getSelectedPondId();
            const currentPond = pondsList.find((p) => p.id === savedPondId) || pondsList[0];
            setSelectedPond(currentPond);
            await farmPondService.setSelectedPondId(currentPond.id);

            setFarmInfo((prev) => ({
              ...prev,
              farmerName: user?.fullName || prev.farmerName,
              farmName: currentFarm.name,
              location: currentFarm.address || prev.location,
              selectedPond: currentPond.name || currentPond.code,
            }));

            await loadPondOperationalData(currentPond.id);
          } else {
            setSelectedPond(null);
            clearPondOperationalState();
            setFarmInfo((prev) => ({
              ...prev,
              farmerName: user?.fullName || prev.farmerName,
              farmName: currentFarm.name,
              location: currentFarm.address || prev.location,
              selectedPond: 'Chưa có ao giám sát',
            }));
          }
        } finally {
          setIsLoadingPonds(false);
        }
      } else {
        setSelectedFarm(null);
        setPonds([]);
        setSelectedPond(null);
        clearPondOperationalState();
        setFarmInfo((prev) => ({
          ...prev,
          farmerName: user?.fullName || prev.farmerName,
          farmName: 'Chưa được phân công trang trại',
          selectedPond: 'Chưa có ao giám sát',
        }));
      }
    } catch (err: any) {
      setFarmError(err?.message || 'Không thể tải danh sách trang trại được phân công');
    } finally {
      setIsLoadingFarms(false);
    }
  }, [isAuthenticated, user?.id, user?.fullName, loadPondOperationalData, clearPondOperationalState]);

  useEffect(() => {
    void (async () => {
      try {
        const storedInv = await Storage.getJSON<InventoryItem[]>(
          AppConfig.storageKeys.cachedInventory
        );
        if (Array.isArray(storedInv) && storedInv.length > 0) {
          setInventory(storedInv);
        }
      } catch {
        // Ignore corrupt cache
      }
    })();
  }, []);

  useEffect(() => {
    loadFarmsAndPonds();
  }, [loadFarmsAndPonds]);

  const loadPondOperationalDataRef = useRef(loadPondOperationalData);
  useEffect(() => {
    loadPondOperationalDataRef.current = loadPondOperationalData;
  }, [loadPondOperationalData]);

  // Kết nối WebSocket thời gian thực khi đã đăng nhập trực tuyến
  useEffect(() => {
    if (!isAuthenticated || isOfflineMode) {
      socketService.disconnect();
      return;
    }

    socketService.connect();
    if (selectedPondIdRef.current) {
      socketService.joinPond(selectedPondIdRef.current);
    }

    const unsubTelemetry = socketService.onTelemetry((payload: TelemetrySocketPayload) => {
      if (!payload || payload.pondId !== selectedPondIdRef.current) return;

      const prev = latestTelemetryRef.current;
      const toOptNum = (v: unknown, fb: number | null | undefined) => {
        if (v === undefined) return fb;
        if (v === null) return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : fb;
      };
      const nextReading: TelemetryReading = {
        id: String(payload.readingId ?? payload.id ?? prev?.id ?? `ws-${Date.now()}`),
        pondId: String(payload.pondId),
        deviceId: String(payload.deviceId ?? prev?.deviceId ?? ''),
        measuredAt: String(payload.measuredAt ?? payload.emittedAt ?? new Date().toISOString()),
        ph: toOptNum(payload.ph, prev?.ph),
        dissolvedOxygenMgL: toOptNum(
          payload.dissolvedOxygenMgL ?? payload.do,
          prev?.dissolvedOxygenMgL
        ),
        temperatureC: toOptNum(
          payload.temperatureC ?? payload.temperature,
          prev?.temperatureC
        ),
        salinityPpt: toOptNum(payload.salinityPpt ?? payload.salinity, prev?.salinityPpt),
        ammoniaMgL: toOptNum(payload.ammoniaMgL ?? payload.nh3, prev?.ammoniaMgL),
        turbidityNtu: toOptNum(payload.turbidityNtu ?? payload.turbidity, prev?.turbidityNtu),
      };

      latestTelemetryRef.current = nextReading;
      setLatestTelemetry(nextReading);
      setFarmInfo((info) => ({
        ...info,
        waterTemp: nextReading.temperatureC ?? undefined,
        dissolvedOxygen: nextReading.dissolvedOxygenMgL ?? undefined,
        ph: nextReading.ph ?? undefined,
        salinity: nextReading.salinityPpt ?? undefined,
        nh3: nextReading.ammoniaMgL ?? undefined,
        turbidity: nextReading.turbidityNtu ?? undefined,
        measuredAt: nextReading.measuredAt,
      }));
    });

    const unsubFeederStatus = socketService.onFeederStatus(
      (payload: FeederStatusSocketPayload) => {
        const currentPondId = selectedPondIdRef.current;
        if (!payload || !currentPondId) return;

        if (payload.pondId && payload.pondId !== 'all' && payload.pondId !== currentPondId) {
          return;
        }
        if (payload.pondId === 'all' && payload.deviceUid) {
          const belongsToPond = pondDevicesRef.current.some(
            (d) => d.deviceUid === payload.deviceUid
          );
          if (!belongsToPond) return;
        }

        const isEmergencyCmd =
          payload.command === 'STOP' || payload.command === 'EMERGENCY_STOP';
        if (payload.mode || isEmergencyCmd) {
          const nextMode = (isEmergencyCmd ? 'emergency_stop' : payload.mode) as DeviceMode;
          setPondDevices((prev) =>
            prev.map((d) => {
              const matches =
                (payload.deviceId && d.id === payload.deviceId) ||
                (payload.deviceUid && d.deviceUid === payload.deviceUid) ||
                d.type === 'feeder';
              if (!matches) return d;
              return {
                ...d,
                mode: nextMode,
                ...(payload.status && ['online', 'offline', 'error', 'maintenance'].includes(payload.status)
                  ? { status: payload.status as DeviceStatus }
                  : {}),
              };
            })
          );
          setIsEmergencyStopped(nextMode === 'emergency_stop');
          setFeederPaused(nextMode === 'manual' || nextMode === 'emergency_stop');
        }

        if (
          payload.status === 'completed' ||
          payload.status === 'stopped' ||
          payload.status === 'failed'
        ) {
          setLiveFeedingProgress(null);
        } else if (
          payload.progressPercent !== undefined ||
          payload.rpm !== undefined ||
          payload.actualAmountKg !== undefined
        ) {
          setLiveFeedingProgress((prev) => ({
            progressPercent: payload.progressPercent ?? prev?.progressPercent,
            rpm: payload.rpm ?? prev?.rpm,
            actualAmountKg: payload.actualAmountKg ?? prev?.actualAmountKg,
            requestedAmountKg: payload.requestedAmountKg ?? prev?.requestedAmountKg,
          }));
        }

        if (payload.hopperKg !== undefined && payload.hopperKg !== null) {
          const parsedHopper = toNumOrNull(payload.hopperKg);
          if (parsedHopper !== null) {
            const clamped = Math.min(maxHopperKgRef.current, Math.max(0, parsedHopper));
            hopperKgRef.current = clamped;
            setHopperKg(clamped);
          }
        }

        const recordId = payload.recordId || payload.id;
        if (recordId) {
          const nextStatus = payload.status as FeedingStatus | undefined;
          const prevRecords = feedingRecordsRef.current;
          const idx = prevRecords.findIndex((r) => r.id === recordId);
          let nextRecords: FeedingRecord[];

          if (idx === -1) {
            const createdRecord: FeedingRecord = {
              id: recordId,
              pondId: payload.pondId && payload.pondId !== 'all' ? payload.pondId : currentPondId,
              deviceId: payload.deviceId ?? null,
              scheduleId: payload.scheduleId ?? null,
              startedAt: payload.emittedAt || new Date().toISOString(),
              finishedAt: payload.finishedAt ?? null,
              requestedAmountKg:
                toNumOrNull(payload.requestedAmountKg ?? payload.feedAmountKg) ?? 0,
              actualAmountKg:
                payload.actualAmountKg !== undefined && payload.actualAmountKg !== null
                  ? Number(payload.actualAmountKg)
                  : null,
              source: payload.scheduleId ? 'schedule' : 'manual',
              status: nextStatus || 'running',
              safetyDecision: (payload.safetyDecision as FeedingRecord['safetyDecision']) ?? null,
              safetyReason: payload.reason ?? null,
              stoppedReason: payload.stoppedReason ?? null,
            };
            nextRecords = [createdRecord, ...prevRecords];
          } else {
            const updated: FeedingRecord = {
              ...prevRecords[idx],
              ...(nextStatus ? { status: nextStatus } : {}),
              ...(payload.actualAmountKg !== undefined && payload.actualAmountKg !== null
                ? { actualAmountKg: Number(payload.actualAmountKg) }
                : {}),
              ...(payload.requestedAmountKg !== undefined && payload.requestedAmountKg !== null
                ? { requestedAmountKg: Number(payload.requestedAmountKg) }
                : {}),
              ...(payload.stoppedReason !== undefined
                ? { stoppedReason: payload.stoppedReason }
                : {}),
              ...(payload.finishedAt !== undefined ? { finishedAt: payload.finishedAt } : {}),
              ...(payload.safetyDecision
                ? { safetyDecision: payload.safetyDecision as FeedingRecord['safetyDecision'] }
                : {}),
            };
            nextRecords = [...prevRecords];
            nextRecords[idx] = updated;
          }

          feedingRecordsRef.current = nextRecords;
          setFeedingRecords(nextRecords);
          applyDailyFeedingSummary(
            summarizeTodayFeeding(feedingSchedulesRef.current, nextRecords)
          );
          setFeedMeals(
            buildFeedMealsForToday(
              feedingSchedulesRef.current,
              nextRecords,
              latestAiRecommendationRef.current
            )
          );
        }
      }
    );

    const unsubDeviceStatus = socketService.onDeviceStatus(
      (payload: DeviceStatusSocketPayload) => {
        if (!payload) return;
        if (payload.pondId && payload.pondId !== selectedPondIdRef.current) return;

        const matchesDevice = (d: Device) =>
          d.id === payload.deviceId ||
          (Boolean(payload.deviceUid) && d.deviceUid === payload.deviceUid);

        const matchedFeeder = pondDevicesRef.current.find(
          (d) => d.type === 'feeder' && matchesDevice(d)
        );

        setPondDevices((prev) =>
          prev.map((d) => {
            if (!matchesDevice(d)) return d;
            return {
              ...d,
              ...(payload.status ? { status: payload.status as DeviceStatus } : {}),
              ...(payload.mode ? { mode: payload.mode as DeviceMode } : {}),
              ...(payload.lastSeenAt !== undefined ? { lastSeenAt: payload.lastSeenAt } : {}),
            };
          })
        );

        if (matchedFeeder && payload.mode) {
          setIsEmergencyStopped(payload.mode === 'emergency_stop');
          setFeederPaused(
            payload.mode === 'manual' || payload.mode === 'emergency_stop'
          );
        }
      }
    );

    const unsubFeedingCompleted = socketService.onFeedingCompleted(
      (payload: FeedingCompletedSocketPayload) => {
        if (!payload || payload.pondId !== selectedPondIdRef.current) return;
        const dedupeKey = String(payload.recordId || payload.emittedAt || '');
        if (dedupeKey) {
          if (seenCompletedIdsRef.current.has(dedupeKey)) return;
          if (seenCompletedIdsRef.current.size > 200) {
            seenCompletedIdsRef.current.clear();
          }
          seenCompletedIdsRef.current.add(dedupeKey);
        }
        setLiveFeedingProgress(null);
        void loadPondOperationalDataRef.current(payload.pondId, { silent: true });
      }
    );

    const unsubAlertNew = socketService.onAlertNew((alert: AlertItem) => {
      if (!alert || !alert.id || alert.pondId !== selectedPondIdRef.current) return;

      const eventKey = `${alert.id}:${alert.status ?? 'open'}`;
      if (seenAlertEventKeysRef.current.has(eventKey)) {
        return;
      }
      if (seenAlertEventKeysRef.current.size > 500) {
        seenAlertEventKeysRef.current.clear();
      }
      seenAlertEventKeysRef.current.add(eventKey);

      const isBrandNewAlert = !seenAlertIdsRef.current.has(alert.id);
      if (seenAlertIdsRef.current.size > 500) {
        seenAlertIdsRef.current.clear();
      }
      seenAlertIdsRef.current.add(alert.id);

      const prevAlerts = alertsRef.current;
      const existingIndex = prevAlerts.findIndex((a) => a.id === alert.id);
      let nextAlerts: AlertItem[];
      if (existingIndex !== -1) {
        nextAlerts = [...prevAlerts];
        nextAlerts[existingIndex] = { ...prevAlerts[existingIndex], ...alert };
      } else {
        nextAlerts = [alert, ...prevAlerts];
      }
      alertsRef.current = nextAlerts;
      setAlerts(nextAlerts);
      setAlertSummary(computeAlertSummaryFromList(nextAlerts));

      // Không phát âm thanh / popup cảnh báo nếu là bản tin đệm khi mất kết nối (isBuffered)
      if (isBrandNewAlert && alert.isBuffered !== true) {
        Alert.alert(
          alert.title || '⚠️ Cảnh Báo Ao Nuôi',
          alert.message || 'Phát hiện cảnh báo mới tại ao nuôi.'
        );
      }
    });

    return () => {
      unsubTelemetry();
      unsubFeederStatus();
      unsubDeviceStatus();
      unsubFeedingCompleted();
      unsubAlertNew();
      socketService.disconnect();
    };
  }, [isAuthenticated, isOfflineMode, applyDailyFeedingSummary]);

  // Tham gia room WebSocket theo ao đang chọn
  useEffect(() => {
    const pondId = selectedPond?.id ?? null;
    if (!isAuthenticated || isOfflineMode) return;
    if (pondId) {
      socketService.joinPond(pondId);
    } else {
      socketService.leavePond();
    }
  }, [isAuthenticated, isOfflineMode, selectedPond?.id]);

  const selectFarm = useCallback(
    async (farmId: string) => {
      const targetFarm = farms.find((f) => f.id === farmId);
      if (!targetFarm) return;

      setSelectedFarm(targetFarm);
      await farmPondService.setSelectedFarmId(targetFarm.id);

      setIsLoadingPonds(true);
      try {
        const pondsList = await farmPondService.getPondsByFarm(
          targetFarm.id,
          undefined,
          user?.id
        );
        setPonds(pondsList);

        if (pondsList.length > 0) {
          const firstPond = pondsList[0];
          setSelectedPond(firstPond);
          await farmPondService.setSelectedPondId(firstPond.id);

          setFarmInfo((prev) => ({
            ...prev,
            farmName: targetFarm.name,
            location: targetFarm.address || prev.location,
            selectedPond: firstPond.name || firstPond.code,
          }));

          await loadPondOperationalData(firstPond.id);
        } else {
          setSelectedPond(null);
          clearPondOperationalState();
        }
      } catch (err: any) {
        setFarmError(err?.message || 'Không thể tải danh sách ao nuôi');
      } finally {
        setIsLoadingPonds(false);
      }
    },
    [farms, user?.id, loadPondOperationalData, clearPondOperationalState]
  );

  const selectPond = useCallback(
    (pondId: string) => {
      const targetPond = ponds.find((p) => p.id === pondId);
      if (!targetPond) return;

      setSelectedPond(targetPond);
      void farmPondService.setSelectedPondId(targetPond.id);

      setFarmInfo((prev) => ({
        ...prev,
        selectedPond: targetPond.name || targetPond.code,
      }));

      void loadPondOperationalData(targetPond.id);
    },
    [ponds, loadPondOperationalData]
  );

  const refreshFarmsAndPonds = useCallback(async () => {
    await loadFarmsAndPonds();
  }, [loadFarmsAndPonds]);

  const refreshPondOperationalData = useCallback(async () => {
    if (selectedPond?.id) {
      await loadPondOperationalData(selectedPond.id);
    }
  }, [selectedPond?.id, loadPondOperationalData]);

  const createFarm = useCallback(
    async (data: CreateFarmRequest): Promise<Farm> => {
      const newFarm = await farmPondService.createFarm(data);
      setFarms((prev) => [newFarm, ...prev]);
      await selectFarm(newFarm.id);
      return newFarm;
    },
    [selectFarm]
  );

  const createPond = useCallback(
    async (data: CreatePondRequest): Promise<Pond> => {
      if (!selectedFarm) {
        throw new Error('Vui lòng chọn trang trại trước khi thêm ao');
      }
      const newPond = await farmPondService.createPond(selectedFarm.id, data);
      setPonds((prev) => [newPond, ...prev]);
      selectPond(newPond.id);
      return newPond;
    },
    [selectedFarm, selectPond]
  );

  /**
   * Đánh giá an toàn trước khi cho ăn (POST /ponds/:pondId/safety-rules/evaluate)
   */
  const evaluateSafetyBeforeFeed = useCallback(
    async (requestedAmountKg: number): Promise<EvaluateSafetyResponse> => {
      if (!selectedPond?.id) {
        const blockedResult: EvaluateSafetyResponse = {
          decision: 'blocked',
          allowedAmountKg: 0,
          requestedAmountKg,
          reasons: ['Chưa chọn ao nuôi hợp lệ.'],
          appliedRules: [],
        };
        setLastSafetyEvaluation(blockedResult);
        return blockedResult;
      }

      const evalResult = await pondService.evaluateSafetyBeforeFeed(
        selectedPond.id,
        {
          ...(feederDevice?.id ? { deviceId: feederDevice.id } : {}),
          requestedAmountKg,
        },
        latestTelemetry
      );
      setLastSafetyEvaluation(evalResult);
      return evalResult;
    },
    [selectedPond?.id, feederDevice?.id, latestTelemetry]
  );

  /**
   * Luồng Cho ăn nhanh (Quick Feed) có khóa bảo vệ qua Safety Rule Engine:
   * 1. Gọi POST /ponds/:pondId/safety-rules/evaluate
   * 2. Nếu blocked -> chặn xả cám & báo lỗi vi phạm an toàn sinh học
   * 3. Nếu adjusted / allowed -> gọi POST /ponds/:pondId/feeding-records
   */
  const triggerQuickFeed = useCallback(
    async (
      requestedAmountKg: number,
      source: FeedingSource = 'manual',
      scheduleId?: string,
      _note?: string
    ): Promise<QuickFeedResult> => {
      if (!selectedPond?.id) {
        return {
          success: false,
          evaluation: {
            decision: 'blocked',
            allowedAmountKg: 0,
            requestedAmountKg,
            reasons: ['Chưa chọn ao nuôi hợp lệ.'],
            appliedRules: [],
          },
          errorMessage: 'Chưa chọn ao nuôi hợp lệ.',
        };
      }

      const evaluation = await evaluateSafetyBeforeFeed(requestedAmountKg);

      if (evaluation.decision === 'blocked') {
        return {
          success: false,
          evaluation,
          isSafetyBlocked: true,
          errorMessage:
            evaluation.reasons.join('; ') ||
            'Chỉ số môi trường nước vượt ngưỡng nguy hiểm. Cấm xả cám!',
        };
      }

      const finalKg =
        evaluation.decision === 'adjusted' ? evaluation.allowedAmountKg : requestedAmountKg;

      try {
        const record = await pondService.triggerFeedingRecord(selectedPond.id, {
          ...(feederDevice?.id ? { deviceId: feederDevice.id } : {}),
          scheduleId,
          requestedAmountKg: finalKg,
          source,
        });

        const nextRecords = [
          record,
          ...feedingRecordsRef.current.filter((r) => r.id !== record.id),
        ];
        feedingRecordsRef.current = nextRecords;
        setFeedingRecords(nextRecords);
        applyDailyFeedingSummary(
          summarizeTodayFeeding(feedingSchedulesRef.current, nextRecords)
        );
        setFeedMeals(
          buildFeedMealsForToday(
            feedingSchedulesRef.current,
            nextRecords,
            latestAiRecommendationRef.current
          )
        );

        if (record.safetyDecision === 'blocked' || record.status === 'stopped') {
          return {
            success: false,
            evaluation,
            record,
            isSafetyBlocked: true,
            errorMessage:
              record.safetyReason ||
              record.stoppedReason ||
              evaluation.reasons.join('; ') ||
              'Cữ cho ăn đã bị chặn bởi Safety Rule Engine.',
          };
        }

        void loadPondOperationalDataRef.current(selectedPond.id, { silent: true });

        return { success: true, evaluation, record };
      } catch (err: any) {
        const statusCode = err?.statusCode || err?.response?.status;
        const errorMessage = err?.message || 'Không thể gửi lệnh cho ăn tới máy chủ.';
        return {
          success: false,
          evaluation,
          errorMessage,
          isSafetyBlocked: statusCode === 422,
        };
      }
    },
    [selectedPond?.id, feederDevice?.id, evaluateSafetyBeforeFeed, applyDailyFeedingSummary]
  );

  /**
   * Yêu cầu AI dự báo khẩu phần ăn mới (POST /ponds/:pondId/ai/predict-feed)
   */
  const requestAiFeedPrediction = useCallback(
    async (overrideDto?: PredictFeedOverrideDto): Promise<PredictFeedResponse | null> => {
      if (!selectedPond?.id) return null;
      try {
        const res = await pondService.predictFeedDemand(selectedPond.id, overrideDto);
        const mappedRec: AiRecommendation = {
          id: res.recommendationId,
          pondId: res.pondId,
          modelName: res.modelName || 'XGBoost-Regressor',
          modelVersion: res.modelVersion || 'v2.0.0',
          predictedFeedAmountKg: res.predictedFeedAmountKg,
          safeAllowedAmountKg: res.safeAllowedAmountKg,
          baseValueKg: res.baseValueKg ?? null,
          biomassKg: res.biomassKg ?? null,
          feedRatePercent: res.feedRatePercent ?? null,
          safetyDecision: res.safetyDecision,
          safetyReason: res.safetyReasons?.length > 0 ? res.safetyReasons.join('; ') : null,
          safetyReasons: res.safetyReasons,
          explanation: res.explanation,
          featureContributions: res.featureContributions,
          inputSnapshot: res.inputSnapshot,
          createdAt: res.createdAt,
        };
        setLatestAiRecommendation(mappedRec);
        return res;
      } catch {
        return null;
      }
    },
    [selectedPond?.id]
  );

  const updateFarmInfo = useCallback((info: Partial<FarmInfo>) => {
    setFarmInfo((prev) => ({ ...prev, ...info }));
  }, []);

  const updateFeedMeal = useCallback((id: string, updates: Partial<FeedingMeal>) => {
    setFeedMeals((prev) => prev.map((m) => (m.id === id ? { ...m, ...updates } : m)));
  }, []);

  const addExtraMeal = useCallback(
    async (kg: number, note: string) => {
      const result = await triggerQuickFeed(kg, 'manual', undefined, note);
      if (!result.success) {
        const isBlocked = result.isSafetyBlocked || result.evaluation.decision === 'blocked';
        Alert.alert(
          isBlocked ? '⛔ KHÓA AN TOÀN SINH HỌC (BLOCKED)' : '❌ KHÔNG THỂ GỬI LỆNH CHO ĂN',
          result.errorMessage ||
            result.evaluation.reasons.join('\n') ||
            'Không thể gửi lệnh cho ăn tới máy chủ.'
        );
        return;
      }
      if (result.evaluation.decision === 'adjusted') {
        Alert.alert(
          '⚠️ ĐÃ ĐIỀU CHỈNH LƯỢNG CÁM AN TOÀN',
          `${result.evaluation.reasons.join('\n')}\n\nKhẩu phần thực tế được phép xả: ${result.evaluation.allowedAmountKg} kg.`
        );
        return;
      }
      Alert.alert(
        'Cho Ăn Nhanh Thành Công',
        `Đã kiểm duyệt Safety Rule Engine và phát lệnh xả ${kg} kg cám cho ao ${selectedPond?.name || ''}!`
      );
    },
    [triggerQuickFeed, selectedPond?.name]
  );

  const toggleFeederPause = useCallback(async () => {
    if (!selectedPond?.id || !feederDevice?.id) {
      Alert.alert(
        'Chưa Có Thiết Bị',
        'Ao chưa được gán máy cho ăn nên không thể thay đổi chế độ vận hành.'
      );
      return;
    }

    const nextPaused = !feederPaused;
    const nextMode: DeviceMode = nextPaused ? 'manual' : 'automatic';
    try {
      await pondService.updateDeviceMode(feederDevice.id, nextMode);
      setPondDevices((prev) =>
        prev.map((d) => (d.id === feederDevice.id ? { ...d, mode: nextMode } : d))
      );
      setFeederPaused(nextPaused);
      Alert.alert(
        nextPaused ? 'Tạm Dừng Máy Ăn' : 'Tiếp Tục Chu Kỳ Tự Động',
        nextPaused
          ? 'Đã chuyển máy cho ăn sang chế độ Thủ công (Tạm dừng chu kỳ rải tự động).'
          : 'Đã chuyển máy cho ăn về chế độ Tự động (Automatic).'
      );
    } catch (err: any) {
      Alert.alert(
        'Lỗi Điều Khiển Máy Ăn',
        err?.message || 'Không thể cập nhật chế độ máy cho ăn tới máy chủ.'
      );
    }
  }, [selectedPond?.id, feederDevice?.id, feederPaused]);

  const addFeederKg = useCallback(
    async (kg: number) => {
      await addExtraMeal(kg, `Bổ sung nhanh +${kg}kg tại bờ ao`);
    },
    [addExtraMeal]
  );

  /**
   * Emergency Stop 1 chạm (POST /devices/:id/emergency-stop)
   */
  const triggerEmergencyStop = useCallback(async () => {
    if (!selectedPond?.id || !feederDevice?.id) {
      Alert.alert(
        'Chưa Có Thiết Bị',
        'Ao chưa được gán máy cho ăn nên không thể kích hoạt dừng khẩn cấp.'
      );
      return;
    }

    try {
      await pondService.triggerEmergencyStop(feederDevice.id);
      setIsEmergencyStopped(true);
      setFeederPaused(true);
      setPondDevices((prev) =>
        prev.map((d) => (d.id === feederDevice.id ? { ...d, mode: 'emergency_stop' } : d))
      );
      Alert.alert(
        '🚨 DỪNG KHẨN CẤP THÀNH CÔNG',
        `Đã gửi lệnh POST /devices/${feederDevice.id}/emergency-stop ngắt động cơ máy cho ăn tức thì qua MQTT!`
      );
    } catch (err: any) {
      const statusCode = err?.statusCode || err?.response?.status;
      const errMsg = err?.message || 'Không thể kết nối tới máy chủ để kích hoạt dừng khẩn cấp.';
      // Chỉ đánh dấu emergency_stop nếu Backend đã xác nhận lưu DB nhưng MQTT gặp sự cố (502/503 từ BE)
      const isMqttDownAfterDbSave =
        statusCode === 502 ||
        (statusCode === 503 && (Boolean(err?.details) || /mqtt|csdl/i.test(errMsg)));

      if (isMqttDownAfterDbSave) {
        setIsEmergencyStopped(true);
        setFeederPaused(true);
        setPondDevices((prev) =>
          prev.map((d) => (d.id === feederDevice.id ? { ...d, mode: 'emergency_stop' } : d))
        );
        Alert.alert('⚠️ ĐÃ KHÓA TRÊN HỆ THỐNG (LỖI MQTT)', errMsg);
      } else {
        Alert.alert('❌ DỪNG KHẨN CẤP THẤT BẠI', errMsg);
      }
    }
  }, [selectedPond?.id, feederDevice?.id]);

  const resetEmergencyStop = useCallback(async () => {
    if (!selectedPond?.id || !feederDevice?.id) {
      Alert.alert('Chưa Có Thiết Bị', 'Ao chưa được gán máy cho ăn.');
      return;
    }

    try {
      await pondService.updateDeviceMode(feederDevice.id, 'automatic');
      setIsEmergencyStopped(false);
      setFeederPaused(false);
      setPondDevices((prev) =>
        prev.map((d) => (d.id === feederDevice.id ? { ...d, mode: 'automatic' } : d))
      );
      Alert.alert(
        'Khôi Phục Trạng Thái Máy Ăn',
        'Đã chuyển chế độ máy ăn từ emergency_stop về automatic. Sẵn sàng vận hành.'
      );
    } catch (err: any) {
      Alert.alert(
        'Lỗi Khôi Phục Máy Ăn',
        err?.message || 'Không thể kết nối tới máy chủ để khôi phục chế độ tự động.'
      );
    }
  }, [selectedPond?.id, feederDevice?.id]);

  const dispenseFeedBag = useCallback((itemId: string, kg = 25) => {
    setInventory((prev) => {
      const next = prev.map((item) => {
        if (item.id === itemId && item.stockCount > 0) {
          return {
            ...item,
            stockCount: item.stockCount - 1,
            totalKgOrL: (item.totalKgOrL || 0) - kg,
          };
        }
        return item;
      });
      void Storage.setJSON(AppConfig.storageKeys.cachedInventory, next);
      return next;
    });

    const maxCap = maxHopperKgRef.current;
    const feeder = feederDeviceRef.current;
    const computedNextHopper = Math.min(maxCap, (hopperKgRef.current ?? 0) + kg);
    hopperKgRef.current = computedNextHopper;
    setHopperKg(computedNextHopper);

    if (feeder?.id) {
      void pondService
        .updateDeviceMetadata(feeder.id, {
          ...feeder.metadata,
          hopperKg: computedNextHopper,
          maxHopperKg: maxCap,
        })
        .catch(() => undefined);
    }

    Alert.alert(
      'Xuất Kho Thành Công',
      `Đã xuất 1 bao (${kg}kg) và nạp trực tiếp vào Thùng Cám Hopper máy ăn!`
    );
  }, []);

  const addInventoryItem = useCallback((item: Omit<InventoryItem, 'id'>) => {
    const newItem: InventoryItem = {
      ...item,
      id: `inv-${Date.now()}`,
    };
    setInventory((prev) => {
      const next = [newItem, ...prev];
      void Storage.setJSON(AppConfig.storageKeys.cachedInventory, next);
      return next;
    });
    Alert.alert('Thành Công', `Đã nhập thêm "${item.name}" vào kho hàng!`);
  }, []);

  /**
   * Xác nhận đã tiếp nhận cảnh báo (PATCH /alerts/:id/acknowledge)
   */
  const acknowledgeAlert = useCallback(
    async (alertId: string) => {
      await alertService.acknowledgeAlert(alertId);
      const now = new Date().toISOString();
      seenAlertEventKeysRef.current.add(`${alertId}:acknowledged`);
      setAlerts((prev) => {
        const next = prev.map((a) =>
          a.id === alertId ? { ...a, status: 'acknowledged', acknowledgedAt: now } : a
        );
        return next;
      });
      const summary = await alertService.getAlertSummary(selectedPond?.id);
      setAlertSummary(summary);
    },
    [selectedPond?.id]
  );

  /**
   * Xác nhận đã khắc phục sự cố ngoài bờ ao (PATCH /alerts/:id/resolve)
   */
  const resolveAlert = useCallback(
    async (alertId: string) => {
      await alertService.resolveAlert(alertId);
      const now = new Date().toISOString();
      seenAlertEventKeysRef.current.add(`${alertId}:resolved`);
      setAlerts((prev) =>
        prev.map((a) =>
          a.id === alertId ? { ...a, status: 'resolved', resolvedAt: now } : a
        )
      );
      const summary = await alertService.getAlertSummary(selectedPond?.id);
      setAlertSummary(summary);
    },
    [selectedPond?.id]
  );

  const contextValue = useMemo<FarmContextType>(
    () => ({
      farms,
      selectedFarm,
      ponds,
      selectedPond,
      isLoadingFarms,
      isLoadingPonds,
      farmError,
      selectFarm,
      selectPond,
      refreshFarmsAndPonds,
      createFarm,
      createPond,
      latestTelemetry,
      latestAiRecommendation,
      predictedTrends,
      pondDevices,
      feederDevice,
      feedingSchedules,
      feedingRecords,
      lastSafetyEvaluation,
      alerts,
      alertSummary,
      isRefreshingPondData,
      refreshPondOperationalData,
      evaluateSafetyBeforeFeed,
      triggerQuickFeed,
      requestAiFeedPrediction,
      acknowledgeAlert,
      resolveAlert,
      farmInfo,
      updateFarmInfo,
      feedMeals,
      updateFeedMeal,
      addExtraMeal,
      dispensedKg,
      targetKg,
      todayFedKg,
      todayTargetKg,
      todayRemainingKg,
      dispensedSessionsToday,
      runningSessionsToday,
      enabledSchedulesTodayCount,
      feederPaused,
      feederRadius,
      hopperKg,
      maxHopperKg,
      isEmergencyStopped,
      liveFeedingProgress,
      toggleFeederPause,
      addFeederKg,
      setFeederRadius,
      triggerEmergencyStop,
      resetEmergencyStop,
      inventory,
      dispenseFeedBag,
      addInventoryItem,
    }),
    [
      farms,
      selectedFarm,
      ponds,
      selectedPond,
      isLoadingFarms,
      isLoadingPonds,
      farmError,
      selectFarm,
      selectPond,
      refreshFarmsAndPonds,
      createFarm,
      createPond,
      latestTelemetry,
      latestAiRecommendation,
      predictedTrends,
      pondDevices,
      feederDevice,
      feedingSchedules,
      feedingRecords,
      lastSafetyEvaluation,
      alerts,
      alertSummary,
      isRefreshingPondData,
      refreshPondOperationalData,
      evaluateSafetyBeforeFeed,
      triggerQuickFeed,
      requestAiFeedPrediction,
      acknowledgeAlert,
      resolveAlert,
      farmInfo,
      updateFarmInfo,
      feedMeals,
      updateFeedMeal,
      addExtraMeal,
      dispensedKg,
      targetKg,
      todayFedKg,
      todayTargetKg,
      todayRemainingKg,
      dispensedSessionsToday,
      runningSessionsToday,
      enabledSchedulesTodayCount,
      feederPaused,
      feederRadius,
      hopperKg,
      maxHopperKg,
      isEmergencyStopped,
      liveFeedingProgress,
      toggleFeederPause,
      addFeederKg,
      triggerEmergencyStop,
      resetEmergencyStop,
      inventory,
      dispenseFeedBag,
      addInventoryItem,
    ]
  );

  return <FarmContext.Provider value={contextValue}>{children}</FarmContext.Provider>;
}

export function useFarm() {
  const context = useContext(FarmContext);
  if (!context) {
    throw new Error('useFarm must be used within a FarmProvider');
  }
  return context;
}
