import * as Location from 'expo-location';

import { ensurePermissions } from '@/features/tracking/recorder';

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: jest.fn(),
  requestBackgroundPermissionsAsync: jest.fn(),
}));
jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));
jest.mock('@/db/client', () => ({ getAppDatabase: jest.fn() }));

const fg = Location.requestForegroundPermissionsAsync as jest.Mock;
const bg = Location.requestBackgroundPermissionsAsync as jest.Mock;

describe('izin rekam jejak', () => {
  beforeEach(() => {
    fg.mockResolvedValue({ status: 'granted' });
    bg.mockResolvedValue({ status: 'granted' });
  });

  it('foreground lalu latar belakang', async () => {
    expect(await ensurePermissions()).toBeNull();
    bg.mockResolvedValue({ status: 'denied' });
    expect(await ensurePermissions()).toBe('background_denied');
    fg.mockResolvedValue({ status: 'denied' });
    expect(await ensurePermissions()).toBe('permission_denied');
  });

  it('APK lama tanpa izin latar belakang di manifest: minta APK baru, tidak melempar error', async () => {
    bg.mockRejectedValue(
      new Error(
        "Call to function 'ExpoLocation.requestBackgroundPermissionsAsync' has been rejected.\n→ Caused by: You need to add `ACCESS_BACKGROUND_LOCATION` to the AndroidManifest",
      ),
    );
    expect(await ensurePermissions()).toBe('app_update_required');
    bg.mockRejectedValue(new Error('lain'));
    expect(await ensurePermissions()).toBe('start_failed');
  });
});
