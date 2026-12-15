import { type ComponentProps } from 'react';
import { Modal } from 'react-native';
import { ScreenInModal } from '../layout/screen-context';

export function ScreenModal({ children, ...props }: ComponentProps<typeof Modal>) {
  return <Modal {...props}>
    <ScreenInModal.Provider value>{children}</ScreenInModal.Provider>
  </Modal>;
}
