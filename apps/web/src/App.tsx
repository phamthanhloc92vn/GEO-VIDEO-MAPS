import { lazy, Suspense, useEffect } from 'react';
import { BrandMark } from './components/icons.js';
import { Button, Spinner, ToastProvider } from './components/ui.js';
import { hrefTo, navigate, useRoute } from './lib/router.js';
import { ConnectScreen } from './screens/ConnectScreen.js';
import { NewProjectScreen } from './screens/NewProjectScreen.js';
import { ProjectsScreen } from './screens/ProjectsScreen.js';
import { AuthProvider, useAuth } from './state/auth.js';

// the editor pulls in the Remotion player and MapLibre: load it only when a project is opened
const EditorScreen = lazy(() => import('./screens/EditorScreen.js'));

function TopBar({ routeName }: { routeName: string }) {
  const { creds, logout } = useAuth();
  const host = creds ? creds.baseUrl.replace(/^https?:\/\//, '') : '';
  return (
    <header className="topbar on-dark">
      <a className="brand" href={hrefTo('/projects')}>
        <BrandMark />
        GeoVideo Maps
      </a>
      <nav aria-label="Điều hướng chính">
        <a
          href={hrefTo('/projects')}
          aria-current={routeName === 'projects' || routeName === 'new' ? 'page' : undefined}
        >
          Dự án
        </a>
        <a href={hrefTo('/connect')} aria-current={routeName === 'connect' ? 'page' : undefined}>
          Kết nối
        </a>
      </nav>
      <span className="spacer" />
      {creds ? (
        <>
          <span className="host" title={creds.baseUrl}>
            {host}
          </span>
          <Button
            variant="ghost"
            size="sm"
            icon="logout"
            onClick={() => {
              if (
                window.confirm(
                  'Đăng xuất sẽ xoá khoá API và các bản nháp chưa lưu trên máy này. Tiếp tục?',
                )
              ) {
                logout();
                navigate('/connect');
              }
            }}
          >
            Đăng xuất
          </Button>
        </>
      ) : null}
    </header>
  );
}

function Routes() {
  const route = useRoute();
  const { api } = useAuth();

  useEffect(() => {
    if (!api && route.name !== 'connect') navigate('/connect');
  }, [api, route.name]);

  let page;
  if (route.name === 'connect' || !api) page = <ConnectScreen />;
  else if (route.name === 'projects') page = <ProjectsScreen />;
  else if (route.name === 'new') page = <NewProjectScreen />;
  else if (route.name === 'editor') {
    page = (
      <Suspense
        fallback={
          <div className="page">
            <Spinner label="Đang mở trình chỉnh sửa..." />
          </div>
        }
      >
        <EditorScreen key={route.params['id']} projectId={route.params['id'] ?? ''} />
      </Suspense>
    );
  } else {
    page = (
      <div className="page">
        <h1>Không tìm thấy trang</h1>
        <p className="muted" style={{ margin: '8px 0 16px' }}>
          Đường dẫn này không tồn tại.
        </p>
        <a className="btn primary" href={hrefTo('/projects')}>
          Về danh sách dự án
        </a>
      </div>
    );
  }
  return (
    <div className="app">
      <TopBar routeName={route.name} />
      <main>{page}</main>
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <Routes />
      </AuthProvider>
    </ToastProvider>
  );
}
