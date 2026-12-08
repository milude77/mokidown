import { cn } from '@utils/classNames';

export default function WorkspaceLayout({
  viewport,
  hasBackground,
  onMouseDown,
  sidebar,
  titleBar,
  tabBar,
  content,
  auxiliary,
  consolePanel,
  footer,
  dragOverlay,
}) {
  const { isMobileLayout, isAndroid, isPortrait } = viewport;
  return (
    <div
      onMouseDown={onMouseDown}
      className={cn(
        'app',
        hasBackground && 'app--background',
        isMobileLayout && 'app--mobile',
        isAndroid && 'app--android',
        isPortrait && 'app--portrait',
      )}
    >
      {sidebar}
      <div className="app__main">
        {titleBar}
        {tabBar}
        <div className="app__body">
          {/* 终端属于编辑列：右栏（auxiliary）从标签栏下方一直延伸到状态栏上方，
              打开终端时只压缩编辑区，不打断右栏高度（VS Code 布局）。 */}
          <div className="app__body-main">
            {content}
            {consolePanel}
          </div>
          {auxiliary}
        </div>
        {footer}
      </div>
      {dragOverlay}
    </div>
  );
}
