import { type ComponentProps } from 'react';
import { Header } from './header';
import { type ScreenToolbarProps, ScreenToolbar } from './screen-toolbar';

export function ScreenHeader({ back, actions, ...heading }: Omit<ComponentProps<typeof Header>, 'right'> & ScreenToolbarProps) {
  return <>
    <ScreenToolbar back={back} actions={actions} />
    <Header {...heading} />
  </>;
}
