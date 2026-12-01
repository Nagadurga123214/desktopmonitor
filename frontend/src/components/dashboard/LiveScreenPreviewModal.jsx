import {
  Cpu,
  Wifi
} from 'lucide-react';
import { Modal } from '../common/Modal';

export function LiveScreenPreviewModal({ employee, isOpen, onClose }) {
  if (!employee) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Live Session Inspector — ${employee.name}`}
      subtitle={`Device: ${employee.device} • ${employee.os} • ${employee.id}`}
      maxWidth="max-w-4xl"
    >
      <div className="space-y-4">
        {/* Stream Telemetry Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-tpl bg-surface2 border border-line text-xs text-ink">
          <div className="flex items-center gap-3">
            <span className="chip !text-[11px] font-medium text-good">
              <span className="status status-office">STREAM ACTIVE</span>
            </span>
            <span className="text-muted">
              Active App:{' '}
              <strong className="text-ink font-semibold">
                {employee.application}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-4 text-muted font-data text-[11px]">
            <span className="flex items-center gap-1">
              <Cpu className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} /> 18% CPU
            </span>
            <span className="flex items-center gap-1">
              <Wifi className="w-3.5 h-3.5 text-good" strokeWidth={1.8} /> 12ms latency
            </span>
            <span>30 FPS</span>
          </div>
        </div>

        {/* Simulated Screen Canvas */}
        <div className="relative rounded-tpl border border-line bg-bg overflow-hidden shadow-2xl">
          {/* Simulated OS Window Header */}
          <div className="flex items-center justify-between px-4 py-2.5 bg-surface2 border-b border-line text-xs">
            <div className="flex items-center gap-2">
              <div className="flex gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-bad/80"></span>
                <span className="w-2.5 h-2.5 rounded-full bg-warn/80"></span>
                <span className="w-2.5 h-2.5 rounded-full bg-good/80"></span>
              </div>
              <span className="font-data text-muted text-[11px] truncate max-w-md">
                {employee.activeWindow}
              </span>
            </div>
            <span className="text-[10px] text-muted font-data">
              2560 × 1440 Display
            </span>
          </div>

          {/* Screen Content Simulation Graphic */}
          <div className="p-6 bg-gradient-to-b from-surface2 to-bg min-h-[300px] flex flex-col justify-between">
            <div className="grid grid-cols-3 gap-3 mb-6">
              <div className="p-3 rounded-xl bg-surface2/80 border border-line space-y-1">
                <span className="eyebrow">
                  Process Focus
                </span>
                <p className="text-xs font-semibold text-ink truncate">
                  {employee.application}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-surface2/80 border border-line space-y-1">
                <span className="eyebrow">
                  Productivity Score
                </span>
                <p className="text-xs font-semibold text-good">
                  {employee.productivityScore}% (Productive)
                </p>
              </div>
              <div className="p-3 rounded-xl bg-surface2/80 border border-line space-y-1">
                <span className="eyebrow">
                  Shift Duration
                </span>
                <p className="text-xs font-semibold text-ink font-data">
                  {employee.shiftTime}
                </p>
              </div>
            </div>

            {/* Mock IDE / Workspace Wireframe preview */}
            <div className="p-4 rounded-xl bg-bg/90 border border-line space-y-3 font-data text-[11px] text-muted">
              <div className="flex items-center justify-between border-b border-line pb-2 text-[10px] text-muted">
                <span>SIMULATED WORKSPACE VIEW</span>
                <span>STATUS: {employee.status.toUpperCase()}</span>
              </div>
              <div className="space-y-1.5 opacity-80">
                <div className="h-2 w-3/4 bg-accent/25 rounded"></div>
                <div className="h-2 w-1/2 bg-surface2 rounded"></div>
                <div className="h-2 w-5/6 bg-accent2/25 rounded"></div>
                <div className="h-2 w-2/3 bg-surface2 rounded"></div>
                <div className="h-2 w-1/3 bg-good/25 rounded"></div>
              </div>
              <div className="pt-2 text-center text-[10px] text-muted">
                Window: "{employee.activeWindow}"
              </div>
            </div>

            {/* Clear Simulation Notice */}
            <div className="mt-4 p-2.5 rounded-full bg-accent/10 border border-accent/20 text-center text-xs text-accent">
              <strong>Demonstration Preview:</strong> Synthesized preview stream for desktop UI evaluation.
            </div>
          </div>
        </div>

        {/* Footer actions */}
        <div className="flex items-center justify-between text-xs text-muted pt-2">
          <span>Last telemetry packet: {employee.lastActive}</span>
          <button
            onClick={onClose}
            className="btn-secondary !text-xs !py-1.5 !px-4"
          >
            Close Session
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default LiveScreenPreviewModal;
