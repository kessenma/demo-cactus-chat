import { useState, useEffect, useCallback, useRef } from 'react';
import { AppState } from 'react-native';
import DeviceInfo from 'react-native-device-info';
import { Directory, Paths, File } from 'expo-file-system';

export interface ModelStorageEntry {
  slug: string;
  bytes: number;
}

export interface DeviceStats {
  memory: {
    total: number;
    used: number;
    usagePercent: number;
  } | null;
  storage: {
    total: number;
    used: number;
    free: number;
    usagePercent: number;
  } | null;
  modelStorage: ModelStorageEntry[];
  totalModelStorageBytes: number;
  downloadingSlugs: Set<string>;
  deviceModel: string;
  systemVersion: string;
  isLoading: boolean;
  refresh: () => void;
  liveMonitoring: boolean;
  setLiveMonitoring: (enabled: boolean) => void;
}

function getDirectorySize(dir: Directory): number {
  let total = 0;
  try {
    if (!dir.exists) return 0;
    for (const item of dir.list()) {
      if (item instanceof File) {
        total += item.size ?? 0;
      } else if (item instanceof Directory) {
        total += getDirectorySize(item);
      }
    }
  } catch {
    // ignore errors for individual entries
  }
  return total;
}

export function useDeviceStats(
  expanded: boolean,
  hasActiveDownloads = false,
  downloadingSlugs: Set<string> = new Set(),
): DeviceStats {
  const [memory, setMemory] = useState<DeviceStats['memory']>(null);
  const [storage, setStorage] = useState<DeviceStats['storage']>(null);
  const [modelStorage, setModelStorage] = useState<ModelStorageEntry[]>([]);
  const [totalModelStorageBytes, setTotalModelStorageBytes] = useState(0);
  const [deviceModel, setDeviceModel] = useState('');
  const [systemVersion, setSystemVersion] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [liveMonitoring, setLiveMonitoring] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hasFetchedRef = useRef(false);

  const fetchMemory = useCallback(async () => {
    const [total, used] = await Promise.all([
      DeviceInfo.getTotalMemory(),
      DeviceInfo.getUsedMemory(),
    ]);
    setMemory({
      total,
      used,
      usagePercent: total > 0 ? (used / total) * 100 : 0,
    });
  }, []);

  const fetchStorage = useCallback(async () => {
    const [total, free] = await Promise.all([
      DeviceInfo.getTotalDiskCapacity(),
      DeviceInfo.getFreeDiskStorage(),
    ]);
    const used = total - free;
    setStorage({
      total,
      used,
      free,
      usagePercent: total > 0 ? (used / total) * 100 : 0,
    });
  }, []);

  const fetchModelStorage = useCallback(() => {
    try {
      const modelsDir = new Directory(Paths.document, 'cactus', 'models');
      if (!modelsDir.exists) {
        setModelStorage([]);
        setTotalModelStorageBytes(0);
        return;
      }

      const entries: ModelStorageEntry[] = [];
      let total = 0;

      for (const item of modelsDir.list()) {
        if (item instanceof Directory) {
          const size = getDirectorySize(item);
          if (size > 0) {
            entries.push({ slug: item.name, bytes: size });
            total += size;
          }
        }
      }

      entries.sort((a, b) => b.bytes - a.bytes);
      setModelStorage(entries);
      setTotalModelStorageBytes(total);
    } catch {
      setModelStorage([]);
      setTotalModelStorageBytes(0);
    }
  }, []);

  const fetchAll = useCallback(async () => {
    setIsLoading(true);
    try {
      await Promise.all([fetchMemory(), fetchStorage()]);
      fetchModelStorage();
    } finally {
      setIsLoading(false);
    }
  }, [fetchMemory, fetchStorage, fetchModelStorage]);

  const refresh = useCallback(() => {
    fetchAll();
  }, [fetchAll]);

  // Fetch device info once (static values)
  useEffect(() => {
    setDeviceModel(DeviceInfo.getModel());
    setSystemVersion(DeviceInfo.getSystemVersion());
  }, []);

  // Fetch stats on first expand
  useEffect(() => {
    if (expanded && !hasFetchedRef.current) {
      hasFetchedRef.current = true;
      fetchAll();
    }
  }, [expanded, fetchAll]);

  // Stop polling when collapsed
  useEffect(() => {
    if (!expanded && liveMonitoring) {
      setLiveMonitoring(false);
    }
  }, [expanded, liveMonitoring]);

  // Live monitoring polling
  useEffect(() => {
    if (liveMonitoring && expanded) {
      intervalRef.current = setInterval(() => {
        fetchMemory();
      }, 5000);
    }

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [liveMonitoring, expanded, fetchMemory]);

  // Poll storage during active downloads
  const downloadIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (hasActiveDownloads && expanded) {
      // Fetch immediately, then poll
      fetchStorage();
      fetchModelStorage();
      downloadIntervalRef.current = setInterval(() => {
        fetchStorage();
        fetchModelStorage();
      }, 3000);
    } else if (!hasActiveDownloads && downloadIntervalRef.current) {
      // Download finished — do one final fetch then stop
      clearInterval(downloadIntervalRef.current);
      downloadIntervalRef.current = null;
      fetchStorage();
      fetchModelStorage();
    }

    return () => {
      if (downloadIntervalRef.current) {
        clearInterval(downloadIntervalRef.current);
        downloadIntervalRef.current = null;
      }
    };
  }, [hasActiveDownloads, expanded, fetchStorage, fetchModelStorage]);

  // Stop polling when app backgrounds
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
        setLiveMonitoring(false);
      }
    });
    return () => sub.remove();
  }, []);

  return {
    memory,
    storage,
    modelStorage,
    totalModelStorageBytes,
    downloadingSlugs,
    deviceModel,
    systemVersion,
    isLoading,
    refresh,
    liveMonitoring,
    setLiveMonitoring,
  };
}
