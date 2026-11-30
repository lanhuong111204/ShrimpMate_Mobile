import { apiClient } from '../client';
import { Endpoints } from '../endpoints';
import { AppConfig } from '@/constants/config';
import { Storage } from '@/utils/storage';
import {
  AdminCheckResponse,
  AuthResponse,
  ChangePasswordRequest,
  FarmerCheckResponse,
  FirstTimePasswordChangeRequest,
  LoginRequest,
  ManagerCheckResponse,
  RegisterRequest,
  ResetPasswordRequest,
  UpdateProfileRequest,
  User,
  VerifyResetOtpRequest,
  VerifyResetOtpResponse,
} from '@/types/auth';

function normalizeUser(user: User): User {
  if (!user.name && user.fullName) user.name = user.fullName;
  if (!user.phone && user.phoneNumber) user.phone = user.phoneNumber;
  const firstLogin = Boolean(user.mustChangePassword ?? user.isFirstLogin);
  user.mustChangePassword = firstLogin;
  user.isFirstLogin = firstLogin;
  return user;
}

export const authService = {
  /**
   * Xác thực tài khoản có quyền Người nuôi (Farmer) hay không
   * Trả về 200 OK nếu là Farmer, 403 Forbidden nếu là Admin hoặc Manager
   */
  async checkFarmerRole(): Promise<FarmerCheckResponse> {
    const response = await apiClient.get<FarmerCheckResponse>(Endpoints.auth.farmerCheck);
    return response.data;
  },

  /**
   * Xác thực tài khoản có quyền Quản lý đầm (Manager) hay không
   * Trả về 200 OK nếu là Manager
   */
  async checkManagerRole(): Promise<ManagerCheckResponse> {
    const response = await apiClient.get<ManagerCheckResponse>(Endpoints.auth.managerCheck);
    return response.data;
  },

  /**
   * Xác thực tài khoản có quyền Quản trị viên (Admin) hay không
   * Trả về 200 OK nếu là Admin
   */
  async checkAdminRole(): Promise<AdminCheckResponse> {
    const response = await apiClient.get<AdminCheckResponse>(Endpoints.auth.adminCheck);
    return response.data;
  },

  async updateProfile(data: UpdateProfileRequest): Promise<User> {
    const payload: UpdateProfileRequest = {};
    if (data.fullName !== undefined && data.fullName.trim() !== '') {
      payload.fullName = data.fullName.trim();
    }
    if (data.phoneNumber !== undefined && data.phoneNumber.trim() !== '') {
      payload.phoneNumber = data.phoneNumber.trim();
    }
    const response = await apiClient.patch<User>(Endpoints.auth.profile, payload);
    const updatedUser = response.data;
    if (updatedUser) {
      normalizeUser(updatedUser);
      await Storage.setJSON(AppConfig.storageKeys.userData, updatedUser);
    }
    return updatedUser;
  },

  async changePassword(data: ChangePasswordRequest): Promise<{ message: string }> {
    const response = await apiClient.patch<{ message: string }>(
      Endpoints.auth.changePassword,
      {
        currentPassword: data.currentPassword,
        newPassword: data.newPassword,
      }
    );
    return response.data;
  },

  /**
   * Đổi mật khẩu lần đầu dành cho Người nuôi nhận tài khoản cấp bởi Quản lý
   * Sử dụng endpoint chuẩn PATCH /auth/change-password theo đặc tả Backend (Mục 3.10)
   */
  async firstTimeChangePassword(data: FirstTimePasswordChangeRequest): Promise<{ message: string }> {
    if (data.currentPassword) {
      return this.changePassword({
        currentPassword: data.currentPassword,
        newPassword: data.newPassword,
      });
    }
    const response = await apiClient.patch<{ message: string }>(
      Endpoints.auth.changePassword,
      {
        currentPassword: data.currentPassword || '',
        newPassword: data.newPassword,
      }
    );
    return response.data;
  },

  async register(data: RegisterRequest): Promise<AuthResponse> {
    const payload = {
      fullName: data.fullName.trim(),
      email: data.email.trim().toLowerCase(),
      phoneNumber: (data.phoneNumber || data.phone || '').trim(),
      password: data.password,
    };

    const response = await apiClient.post<AuthResponse>(Endpoints.auth.register, payload, {
      skipAuth: true,
    });

    const resData = response.data;
    if (resData?.accessToken) {
      await Storage.setItem(AppConfig.storageKeys.authToken, resData.accessToken);
      if (resData.refreshToken) {
        await Storage.setItem(AppConfig.storageKeys.refreshToken, resData.refreshToken);
      }
      if (resData.user) {
        normalizeUser(resData.user);
        await Storage.setJSON(AppConfig.storageKeys.userData, resData.user);
      }
    }
    return resData;
  },

  async login(credentials: LoginRequest): Promise<AuthResponse> {
    const payload = {
      identifier: (credentials.identifier || credentials.email || credentials.phone || '').trim(),
      password: credentials.password,
    };

    const response = await apiClient.post<AuthResponse>(Endpoints.auth.login, payload, {
      skipAuth: true,
    });

    const data = response.data;
    if (data?.accessToken) {
      await Storage.setItem(AppConfig.storageKeys.authToken, data.accessToken);
      if (data.refreshToken) {
        await Storage.setItem(AppConfig.storageKeys.refreshToken, data.refreshToken);
      }
      if (data.user) {
        normalizeUser(data.user);
        await Storage.setJSON(AppConfig.storageKeys.userData, data.user);
      }
    }
    return data;
  },

  async forgotPassword(identifier: string): Promise<{ message: string }> {
    const response = await apiClient.post<{ message: string }>(
      Endpoints.auth.forgotPassword,
      { identifier: identifier.trim() },
      { skipAuth: true }
    );
    return response.data;
  },

  async resendOtp(identifier: string): Promise<{ message: string }> {
    const response = await apiClient.post<{ message: string }>(
      Endpoints.auth.resendOtp,
      { identifier: identifier.trim() },
      { skipAuth: true }
    );
    return response.data;
  },

  async verifyResetOtp(data: VerifyResetOtpRequest): Promise<VerifyResetOtpResponse> {
    const response = await apiClient.post<VerifyResetOtpResponse>(
      Endpoints.auth.verifyResetOtp,
      {
        identifier: data.identifier.trim(),
        otp: data.otp.trim(),
      },
      { skipAuth: true }
    );
    return response.data;
  },

  async resetPassword(data: ResetPasswordRequest): Promise<{ message: string }> {
    const response = await apiClient.post<{ message: string }>(
      Endpoints.auth.resetPassword,
      {
        identifier: data.identifier.trim(),
        otp: data.otp.trim(),
        newPassword: data.newPassword,
      },
      { skipAuth: true }
    );
    return response.data;
  },

  async loginOffline(): Promise<AuthResponse> {
    const offlineUser: User = {
      id: 'usr_offline',
      email: 'offline@shrimpmate.local',
      phoneNumber: 'Ngoại tuyến',
      phone: 'Ngoại tuyến',
      fullName: 'Bà Con Đầm Tôm (Bờ Ao Ngoại Tuyến)',
      name: 'Bà Con Đầm Tôm (Bờ Ao Ngoại Tuyến)',
      role: 'farmer',
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    const offlineAuth: AuthResponse = {
      accessToken: 'offline_session_shrimpmate',
      refreshToken: 'offline_refresh_shrimpmate',
      user: offlineUser,
    };
    await Storage.setItem(AppConfig.storageKeys.authToken, offlineAuth.accessToken);
    await Storage.setJSON(AppConfig.storageKeys.userData, offlineUser);
    return offlineAuth;
  },

  async getMe(): Promise<User | null> {
    const token = await Storage.getItem(AppConfig.storageKeys.authToken);
    if (!token) {
      return null;
    }

    if (token === 'offline_session_shrimpmate') {
      const cached = await Storage.getJSON<User>(AppConfig.storageKeys.userData);
      return cached ? normalizeUser(cached) : null;
    }

    try {
      const response = await apiClient.get<User>(Endpoints.auth.me);
      if (response.data) {
        normalizeUser(response.data);
        await Storage.setJSON(AppConfig.storageKeys.userData, response.data);
      }
      return response.data ?? null;
    } catch {
      const cached = await Storage.getJSON<User>(AppConfig.storageKeys.userData);
      return cached ? normalizeUser(cached) : null;
    }
  },

  async logout(): Promise<void> {
    try {
      const token = await Storage.getItem(AppConfig.storageKeys.authToken);
      if (token && token !== 'offline_session_shrimpmate') {
        await apiClient.post(Endpoints.auth.logout);
      }
    } catch {
      // Bỏ qua lỗi mạng hoặc 401 khi token đã hết hạn
    } finally {
      await Storage.removeItem(AppConfig.storageKeys.authToken);
      await Storage.removeItem(AppConfig.storageKeys.refreshToken);
      await Storage.removeItem(AppConfig.storageKeys.userData);
    }
  },
};
