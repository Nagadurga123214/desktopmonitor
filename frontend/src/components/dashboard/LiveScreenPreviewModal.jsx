import { Camera } from 'lucide-react';
import { Modal } from '../common/Modal';

export function LiveScreenPreviewModal({ employee, isOpen, onClose }) {
  if (!employee) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Screen Preview — ${employee.name || employee.fullName || 'Employee'}`}
      subtitle="Live screen streaming is not enabled; inspect periodic screenshots instead."
      maxWidth="max-w-xl"
    >
      <div className="p-6 rounded-tpl border border-line bg-surface2/60 text-center space-y-2 text-xs text-muted">
        <Camera className="w-8 h-8 text-accent mx-auto opacity-70" strokeWidth={1.8} />
        <p className="text-sm font-semibold text-ink">
          Live Video Stream Unavailable
        </p>
        <p>
          This system records privacy-scoped periodic screenshots at the configured interval rather than continuous live video streaming.
        </p>
      </div>
    </Modal>
  );
}

export default LiveScreenPreviewModal;
