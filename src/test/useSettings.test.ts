import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSettings, useSettingsOwner } from '../hooks/useSettings';
import { useAppStore } from '../stores/appStore';
import { invoke } from '@tauri-apps/api/core';

const mockedInvoke = vi.mocked(invoke);

describe('useSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    useAppStore.setState({
      fontFamily: 'Segoe UI Variable',
      fontSize: 15,
      theme: 'system',
      language: 'en',
      recentFiles: [],
      enabledPlugins: ['export-pdf'],
      removedBundledPlugins: [],
    });
    // Мок read_settings при монтировании
    mockedInvoke.mockResolvedValue({
      font_family: 'Segoe UI Variable',
      font_size: 15,
      theme: 'system',
      recent_files: [],
      enabled_plugins: ['export-pdf'],
      removed_bundled_plugins: [],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('должен загрузить настройки при монтировании', async () => {
    mockedInvoke.mockResolvedValueOnce({
      font_family: 'Georgia',
      font_size: 18,
      theme: 'dark',
      recent_files: ['file.md'],
      enabled_plugins: ['export-pdf'],
      removed_bundled_plugins: [],
    });

    renderHook(() => useSettingsOwner());

    // Дождаться выполнения промиса
    await vi.runAllTimersAsync();

    const state = useAppStore.getState();
    expect(state.fontFamily).toBe('Georgia');
    expect(state.fontSize).toBe(18);
    expect(state.theme).toBe('dark');
  });

  it('changeFontFamily — должен обновлять шрифт', () => {
    const { result } = renderHook(() => useSettings());

    act(() => {
      result.current.changeFontFamily('Consolas');
    });

    expect(useAppStore.getState().fontFamily).toBe('Consolas');
  });

  it('должен указывать язык интерфейса при запуске и после загрузки настроек', async () => {
    mockedInvoke.mockResolvedValueOnce({ language: 'ru' });
    renderHook(() => useSettingsOwner());
    expect(document.documentElement.lang).toBe('en');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(document.documentElement.lang).toBe('ru');
  });

  it('changeFontSize — должен ограничивать размер от 10 до 32', () => {
    const { result } = renderHook(() => useSettings());

    act(() => result.current.changeFontSize(5));
    expect(useAppStore.getState().fontSize).toBe(10);

    act(() => result.current.changeFontSize(50));
    expect(useAppStore.getState().fontSize).toBe(32);

    act(() => result.current.changeFontSize(20));
    expect(useAppStore.getState().fontSize).toBe(20);
  });

  it('changeTheme — должен переключать тему', () => {
    const { result } = renderHook(() => useSettings());

    act(() => result.current.changeTheme('dark'));
    expect(useAppStore.getState().theme).toBe('dark');

    act(() => result.current.changeTheme('light'));
    expect(useAppStore.getState().theme).toBe('light');
  });

  it('должен сохранять список включённых плагинов', async () => {
    mockedInvoke.mockImplementation((cmd) => {
      if (cmd === 'read_settings') {
        return Promise.resolve({
          font_family: 'Segoe UI Variable',
          font_size: 15,
          theme: 'system',
          recent_files: [],
          enabled_plugins: ['export-pdf'],
          removed_bundled_plugins: ['export-pdf'],
        });
      }
      return Promise.resolve(true);
    });

    renderHook(() => useSettingsOwner());
    await vi.advanceTimersByTimeAsync(500);

    expect(mockedInvoke).toHaveBeenCalledWith('write_settings', {
      settings: expect.objectContaining({
        enabled_plugins: ['export-pdf'],
        removed_bundled_plugins: ['export-pdf'],
      }),
    });
  });

  it('persist включает autosave из загруженных настроек', async () => {
    mockedInvoke.mockImplementation((cmd) => {
      if (cmd === 'read_settings') {
        return Promise.resolve({
          font_family: 'Segoe UI Variable',
          font_size: 15,
          theme: 'system',
          recent_files: [],
          enabled_plugins: ['export-pdf'],
          removed_bundled_plugins: [],
          autosave: true,
        });
      }
      return Promise.resolve(true);
    });

    renderHook(() => useSettingsOwner());
    await vi.advanceTimersByTimeAsync(500);

    // Значение попало в стор при загрузке и уходит обратно на диск при persist
    expect(useAppStore.getState().autosave).toBe(true);
    expect(mockedInvoke).toHaveBeenCalledWith('write_settings', {
      settings: expect.objectContaining({
        autosave: true,
      }),
    });
  });

  it('persist не стартует до завершения первичной загрузки', async () => {
    // read_settings «завис»: резолвим его вручную в середине теста
    let resolveRead: (value: unknown) => void = () => {};
    mockedInvoke.mockImplementation((cmd) => {
      if (cmd === 'read_settings') {
        return new Promise((resolve) => {
          resolveRead = resolve;
        });
      }
      return Promise.resolve(true);
    });

    renderHook(() => useSettingsOwner());

    // Несколько debounce-окон прошло, а persist ни разу не сработал:
    // иначе дефолтный слепок стора перезаписал бы настройки на диске
    await vi.advanceTimersByTimeAsync(2000);
    expect(mockedInvoke).not.toHaveBeenCalledWith('write_settings', expect.anything());

    // Загрузка завершилась — автосейв разблокирован
    await act(async () => {
      resolveRead({
        font_family: 'Georgia',
        font_size: 15,
        theme: 'system',
        recent_files: [],
        enabled_plugins: ['export-pdf'],
        removed_bundled_plugins: [],
      });
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(mockedInvoke).toHaveBeenCalledWith('write_settings', expect.anything());
  });

  it('лёгкий useSettings не читает настройки и не запускает автосейв', async () => {
    renderHook(() => useSettings());
    renderHook(() => useSettings());

    await vi.advanceTimersByTimeAsync(2000);

    expect(mockedInvoke).not.toHaveBeenCalled();
  });

  it('владелец загружает настройки ровно один раз рядом с потребителем', async () => {
    renderHook(() => {
      useSettingsOwner();
      useSettings();
    });

    await vi.advanceTimersByTimeAsync(1000);

    const readCalls = mockedInvoke.mock.calls.filter(([cmd]) => cmd === 'read_settings');
    expect(readCalls).toHaveLength(1);
  });
});
