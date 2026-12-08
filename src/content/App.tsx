import React, { useCallback, useEffect, useState } from 'react';
import { DEFAULT_SETTINGS } from '../config/constants';
import { detectWebsiteSupport } from '../config/supportedDomains';
import { FloatingWidget } from '../components/FloatingWidget';
import type { ExtensionMessage, WebsiteDetectionResult } from '../types/extension';
import {
  isExtensionContextValid,
  loadExecutionState,
  loadPendingInspection,
  loadSettings,
  saveSettings,
} from '../utils/chromeApi';

interface AppProps {
  initialDetection?: WebsiteDetectionResult;
}

function getCurrentLocationDetection(): WebsiteDetectionResult {
  return detectWebsiteSupport(window.location.hostname, window.location.protocol);
}

export const App: React.FC<AppProps> = ({ initialDetection }) => {
  const [detection, setDetection] = useState<WebsiteDetectionResult>(
    () => initialDetection ?? getCurrentLocationDetection(),
  );
  // Panel always starts closed on page load; persisted settings track user preferences.
  const [isOpen, setIsOpen] = useState(DEFAULT_SETTINGS.isPanelOpen);
  const [isMinimized, setIsMinimized] = useState(DEFAULT_SETTINGS.isMinimized);

  useEffect(() => {
    let isMounted = true;

    void loadSettings().then((loaded) => {
      if (isMounted) {
        setIsMinimized(loaded.isMinimized);
      }
    });

    void loadExecutionState().then((savedExecution) => {
      if (
        isMounted &&
        savedExecution &&
        savedExecution.status === 'Running' &&
        detection.isSupported
      ) {
        setIsOpen(true);
        setIsMinimized(false);
      }
    });

    void loadPendingInspection().then((pending) => {
      if (isMounted && pending && detection.isSupported) {
        setIsOpen(true);
        setIsMinimized(false);
      }
    });

    const handleLocationUpdate = () => {
      setDetection(getCurrentLocationDetection());
    };

    window.addEventListener('popstate', handleLocationUpdate);
    window.addEventListener('hashchange', handleLocationUpdate);

    const handleRuntimeMessage = (
      message: ExtensionMessage,
      _sender: chrome.runtime.MessageSender,
      sendResponse: (response?: unknown) => void,
    ) => {
      if (message?.type === 'TOGGLE_PANEL') {
        setIsOpen((prev) => {
          const nextOpen = !prev;
          setIsMinimized(false);
          void saveSettings({ isPanelOpen: nextOpen, isMinimized: false });
          return nextOpen;
        });
        sendResponse({ ok: true });
      }
      return false;
    };

    if (isExtensionContextValid()) {
      chrome.runtime?.onMessage?.addListener(handleRuntimeMessage);
    }

    return () => {
      isMounted = false;
      window.removeEventListener('popstate', handleLocationUpdate);
      window.removeEventListener('hashchange', handleLocationUpdate);
      if (isExtensionContextValid()) {
        chrome.runtime?.onMessage?.removeListener(handleRuntimeMessage);
      }
    };
  }, []);

  const handleToggleOpen = useCallback(() => {
    setIsOpen((prev) => {
      const nextOpen = !prev;
      setIsMinimized(false);
      void saveSettings({ isPanelOpen: nextOpen, isMinimized: false });
      return nextOpen;
    });
  }, []);

  const handleClose = useCallback(() => {
    setIsOpen(false);
    setIsMinimized(false);
    void saveSettings({ isPanelOpen: false, isMinimized: false });
  }, []);

  const handleMinimize = useCallback(() => {
    setIsOpen(true);
    setIsMinimized(true);
    void saveSettings({ isPanelOpen: true, isMinimized: true });
  }, []);

  const handleRestore = useCallback(() => {
    setIsOpen(true);
    setIsMinimized(false);
    void saveSettings({ isPanelOpen: true, isMinimized: false });
  }, []);

  if (!detection.isHttpProtocol) {
    return null;
  }

  return (
    <FloatingWidget
      detection={detection}
      isOpen={isOpen}
      isMinimized={isMinimized}
      onToggleOpen={handleToggleOpen}
      onClose={handleClose}
      onMinimize={handleMinimize}
      onRestore={handleRestore}
    />
  );
};
