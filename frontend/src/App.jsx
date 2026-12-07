import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { IdleTrackerProvider } from './context/IdleTrackerContext';
import { AppRoutes } from './routes/AppRoutes';

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <IdleTrackerProvider>
          <AppRoutes />
        </IdleTrackerProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
