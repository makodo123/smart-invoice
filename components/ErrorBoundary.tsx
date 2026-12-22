import React from 'react';

/** 畫面發生未預期的錯誤時，顯示說明與重新整理按鈕，而不是整頁空白 */
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('Unexpected render error', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="min-h-screen flex items-center justify-center p-6" role="alert">
        <div className="max-w-sm bg-white rounded-2xl shadow-lg p-6 text-center">
          <h1 className="text-lg font-bold text-gray-800 mb-2">網站發生錯誤</h1>
          <p className="text-sm text-gray-600 mb-4">請重新整理再試一次，歷史紀錄不會被刪除。</p>
          <button onClick={() => window.location.reload()} className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-lg">
            重新整理
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
