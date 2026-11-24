import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { apiClient } from '@/api/client';
import { authService } from '@/api/services/auth.service';
import { AppConfig } from '@/constants/config';
import { Storage } from '@/utils/storage';
import {
  ChangePasswordRequest,
  LoginRequest,
  RegisterRequest,
  ResetPasswordRequest,
  UpdateProfileRequest,
  User,
  VerifyResetOtpRequest,
  VerifyResetOtpResponse,
} from '@/types/auth';

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isOfflineMode: boolean;
  isFirstLogin: boolean;
  login: (credentials: LoginRequest) => Promise<User>;
  register: (data: RegisterRequest) => Promise<void>;
  forgotPassword: (identifier: string) => Promise<string>;
  verifyResetOtp: (data: VerifyResetOtpRequest) => Promise<VerifyResetOtpResponse>;
  resendOtp: (identifier: string) => Promise<string>;
  resetPassword: (data: ResetPasswordRequest) => Promise<string>;
  changePassword: (data: ChangePasswordRequest) => Promise<string>;
  firstTimeChangePassword: (newPassword: string, currentPassword?: string) => Promise<string>;
  updateProfile: (data: UpdateProfileRequest) => Promise<User>;
  refreshUserProfile: () => Promise<User | null>;
  loginOffline: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const isLoggingOutRef = useRef(false);
  const isOfflineMode = user?.role === 'guest_offline' || user?.id === 'usr_offline';

  useEffect(() => {
    // Đăng ký lắng nghe sự kiện hết hạn phiên đăng nhập từ ApiClient (401 refresh failed)
    const unsubscribeSession = apiClient.onSessionExpired(() => {
      void Promise.all([
        Storage.removeItem(AppConfig.storageKeys.authToken),
        Storage.removeItem(AppConfig.storageKeys.refreshToken),
        Storage.removeItem(AppConfig.storageKeys.userData),
      ]);
      setUser(null);
    });

    async function initAuth() {
      try {
        const token = await Storage.getItem(AppConfig.storageKeys.authToken);
        if (!token) {
          setUser(null);
          return;
        }

        const currentUser = await authService.getMe();
        if (currentUser) {
          if (token === 'offline_session_shrimpmate') {
            setUser(currentUser);
            return;
          }

          // Cold boot guard: Nếu user là admin hoặc manager thì lập tức hủy phiên
          if (currentUser.role === 'admin' || currentUser.role === 'manager') {
            await authService.logout();
            setUser(null);
          } else {
            // Xác thực quyền farmer với backend
            try {
              await authService.checkFarmerRole();
              setUser(currentUser);
            } catch (err: any) {
              if (err?.statusCode === 403 || err?.response?.status === 403) {
                await authService.logout();
                setUser(null);
              } else {
                // Lỗi mạng hoặc offline, tin tưởng dữ liệu farmer đã lưu trong cache
                setUser(currentUser);
              }
            }
          }
        } else {
          setUser(null);
        }
      } catch {
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    }

    initAuth();

    return () => {
      unsubscribeSession();
    };
  }, []);

  const login = async (credentials: LoginRequest) => {
    isLoggingOutRef.current = false;
    setIsLoading(true);
    try {
      const response = await authService.login(credentials);
      const userRole = response.user?.role;

      // 1. Chặn sớm theo vai trò trả về trong user profile
      if (userRole === 'admin') {
        await authService.logout();
        setUser(null);
        const forbiddenError = new Error(
          'Tài khoản Quản trị viên không được phép truy cập ứng dụng di động. Vui lòng đăng nhập trên hệ thống Quản trị Web.'
        );
        (forbiddenError as any).statusCode = 403;
        (forbiddenError as any).forbiddenRole = 'admin';
        (forbiddenError as any).isForbiddenAdmin = true;
        throw forbiddenError;
      }

      if (userRole === 'manager') {
        await authService.logout();
        setUser(null);
        const forbiddenError = new Error(
          'Tài khoản Quản lý trang trại vui lòng đăng nhập trên hệ thống Quản lý Web để cấu hình ao và phân công nhân sự.'
        );
        (forbiddenError as any).statusCode = 403;
        (forbiddenError as any).forbiddenRole = 'manager';
        (forbiddenError as any).isForbiddenManager = true;
        throw forbiddenError;
      }

      // 2. RBAC Guard: Bắt buộc gọi GET /auth/farmer-check để kiểm tra quyền Người nuôi
      try {
        await authService.checkFarmerRole();
        setUser(response.user);
        return response.user;
      } catch (checkErr: any) {
        // Nếu trả về 403 Forbidden
        await authService.logout();
        setUser(null);
        const isManager = userRole === 'manager' || checkErr?.role === 'manager';
        const forbiddenError = new Error(
          checkErr?.message ||
          (isManager
            ? 'Tài khoản Quản lý trang trại vui lòng đăng nhập trên hệ thống Quản lý Web để quản lý trang trại và phân công ao nuôi.'
            : 'Tài khoản Quản trị viên không được phép truy cập ứng dụng di động. Vui lòng đăng nhập trên hệ thống Quản trị Web.')
        );
        (forbiddenError as any).statusCode = 403;
        (forbiddenError as any).forbiddenRole = isManager ? 'manager' : 'admin';
        (forbiddenError as any).isForbiddenAdmin = !isManager;
        (forbiddenError as any).isForbiddenManager = isManager;
        throw forbiddenError;
      }
    } finally {
      setIsLoading(false);
    }
  };

  const register = async (data: RegisterRequest) => {
    isLoggingOutRef.current = false;
    setIsLoading(true);
    try {
      const response = await authService.register(data);
      // Mặc định tài khoản đăng ký mới là farmer
      setUser(response.user);
    } finally {
      setIsLoading(false);
    }
  };

  const forgotPassword = async (identifier: string): Promise<string> => {
    const res = await authService.forgotPassword(identifier);
    return res.message;
  };

  const verifyResetOtp = async (data: VerifyResetOtpRequest): Promise<VerifyResetOtpResponse> => {
    return await authService.verifyResetOtp(data);
  };

  const resendOtp = async (identifier: string): Promise<string> => {
    const res = await authService.resendOtp(identifier);
    return res.message;
  };

  const resetPassword = async (data: ResetPasswordRequest): Promise<string> => {
    const res = await authService.resetPassword(data);
    return res.message;
  };

  const changePassword = async (data: ChangePasswordRequest): Promise<string> => {
    const res = await authService.changePassword(data);
    return res.message;
  };

  const firstTimeChangePassword = async (
    newPassword: string,
    currentPassword?: string
  ): Promise<string> => {
    setIsLoading(true);
    try {
      const res = await authService.firstTimeChangePassword({
        currentPassword,
        newPassword,
      });
      if (user) {
        const loginIdentifier = user.phoneNumber || user.email;
        if (loginIdentifier) {
          try {
            const reloginRes = await authService.login({
              identifier: loginIdentifier,
              password: newPassword,
            });
            if (reloginRes?.user) {
              const refreshedUser: User = {
                ...reloginRes.user,
                mustChangePassword: false,
                isFirstLogin: false,
              };
              setUser(refreshedUser);
              await Storage.setJSON(AppConfig.storageKeys.userData, refreshedUser);
              return res.message || 'Đổi mật khẩu lần đầu thành công';
            }
          } catch {
            // Fallback cập nhật cục bộ nếu mạng chập chờn
          }
        }
        const updatedUser: User = {
          ...user,
          mustChangePassword: false,
          isFirstLogin: false,
        };
        setUser(updatedUser);
        await Storage.setJSON(AppConfig.storageKeys.userData, updatedUser);
      }
      return res.message || 'Đổi mật khẩu lần đầu thành công';
    } finally {
      setIsLoading(false);
    }
  };

  const updateProfile = async (data: UpdateProfileRequest): Promise<User> => {
    const updatedUser = await authService.updateProfile(data);
    setUser(updatedUser);
    return updatedUser;
  };

  const refreshUserProfile = async (): Promise<User | null> => {
    if (!user || isOfflineMode || isLoggingOutRef.current) {
      return null;
    }
    try {
      const updatedUser = await authService.getMe();
      if (updatedUser && !isLoggingOutRef.current) {
        setUser(updatedUser);
      }
      return updatedUser;
    } catch {
      return user;
    }
  };

  const loginOffline = async () => {
    isLoggingOutRef.current = false;
    setIsLoading(true);
    try {
      const response = await authService.loginOffline();
      setUser(response.user);
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    isLoggingOutRef.current = true;
    setIsLoading(true);
    try {
      await authService.logout();
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: !!user,
        isOfflineMode,
        isFirstLogin: Boolean(user?.mustChangePassword || user?.isFirstLogin),
        login,
        register,
        forgotPassword,
        verifyResetOtp,
        resendOtp,
        resetPassword,
        changePassword,
        firstTimeChangePassword,
        updateProfile,
        refreshUserProfile,
        loginOffline,
        logout,
      }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
