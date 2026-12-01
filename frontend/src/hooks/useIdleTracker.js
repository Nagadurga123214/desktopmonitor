import { useContext } from 'react';
import { IdleTrackerContext } from '../context/idleTrackerContextDef';

export function useIdleTracker() {
  const context = useContext(IdleTrackerContext);
  if (!context) {
    throw new Error('useIdleTracker must be used within an IdleTrackerProvider');
  }
  return context;
}
