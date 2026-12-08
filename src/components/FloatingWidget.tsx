import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, X } from 'lucide-react';
import { EXTENSION_NAME } from '../config/constants';
import { detectWebsiteSupport } from '../config/supportedDomains';
import {
  inspectSupportedPageDom,
  observeSupportedDomChanges,
} from '../services/domInspector';
import {
  resumeWorkflowExecution,
  startWorkflowExecution,
} from '../services/workflowExecutor';
import type {
  AgentInterpretPayload,
  AgentMessagePayload,
  ClarificationActionRequired,
  DomInspectionReport,
  DomInspectionResponseData,
  ExecutionAuditEntry,
  ExtensionMessageResponse,
  WebsiteDetectionResult,
  WebsiteDiscoveryData,
  WebsiteStatusData,
  WorkflowExecutionState,
  WorkflowPlan,
} from '../types/extension';
import {
  RUNTIME_INVALIDATED_ERROR,
  clearExecutionState,
  clearPendingInspection,
  fetchExecutionHistory,
  fetchWebsiteStatus,
  getRuntimeUnavailableReason,
  isExtensionContextInvalidated,
  isExtensionContextValid,
  loadExecutionState,
  loadPendingInspection,
  reportWorkflowExecutionLog,
  requestWorkflowExecution,
  saveExecutionState,
  savePendingInspection,
  sendWebsiteDomInspection,
  submitAgentInterpret,
  triggerWebsiteDiscovery,
  triggerWebsiteRefresh,
} from '../utils/chromeApi';
import { BrandLogo } from './BrandLogo';
import { SupportedAssistantPanel } from './SupportedAssistantPanel';
import { UnsupportedSitePanel } from './UnsupportedSitePanel';
import type { DomInspectionUiState } from './WebsiteIntelligenceSection';

interface FloatingWidgetProps {
  detection: WebsiteDetectionResult;
  isOpen: boolean;
  isMinimized: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onRestore: () => void;
  onSendMessage?: (
    message: string,
    domain: string,
  ) => Promise<ExtensionMessageResponse<AgentMessagePayload>>;
  onInterpretIntent?: (
    message: string,
    domain: string,
    currentUrl?: string,
  ) => Promise<ExtensionMessageResponse<AgentInterpretPayload>>;
  onFetchWebsiteStatus?: (
    domain: string,
  ) => Promise<ExtensionMessageResponse<WebsiteStatusData>>;
  onDiscoverWebsite?: (
    domain: string,
  ) => Promise<ExtensionMessageResponse<WebsiteDiscoveryData>>;
  onRefreshWebsite?: (
    domain: string,
  ) => Promise<ExtensionMessageResponse<WebsiteDiscoveryData>>;
  onSendDomInspection?: (
    report: DomInspectionReport,
  ) => Promise<ExtensionMessageResponse<DomInspectionResponseData>>;
  onExecuteWorkflow?: (
    workflow: WorkflowPlan,
    onProgress: (state: WorkflowExecutionState) => void,
    confirmSensitiveActions?: boolean,
  ) => Promise<WorkflowExecutionState>;
  onNavigateToUrl?: (url: string) => void;
  enableAutoDomInspection?: boolean;
}

export const FloatingWidget: React.FC<FloatingWidgetProps> = ({
  detection,
  isOpen,
  isMinimized,
  onToggleOpen,
  onClose,
  onMinimize,
  onRestore,
  onSendMessage,
  onInterpretIntent = submitAgentInterpret,
  onFetchWebsiteStatus = fetchWebsiteStatus,
  onDiscoverWebsite = triggerWebsiteDiscovery,
  onRefreshWebsite = triggerWebsiteRefresh,
  onSendDomInspection = sendWebsiteDomInspection,
  onExecuteWorkflow,
  onNavigateToUrl = (url: string) => window.location.assign(url),
  enableAutoDomInspection = true,
}) => {
  const [intentInput, setIntentInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [loadingStage, setLoadingStage] = useState<string | null>(null);
  const [interpretResult, setInterpretResult] = useState<AgentInterpretPayload | null>(null);
  const [executionState, setExecutionState] = useState<WorkflowExecutionState | null>(null);
  const [backendResponse, setBackendResponse] = useState<AgentMessagePayload | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [aiUnavailableMessage, setAiUnavailableMessage] = useState<string | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  const executionCancelledRef = useRef(false);
  const executionResumedRef = useRef(false);
  const pendingInspectionResumedRef = useRef(false);
  const lastSubmittedPromptRef = useRef<string>('');
  const [auditHistory, setAuditHistory] = useState<ExecutionAuditEntry[] | null>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  // Phase 3 Website Intelligence state
  const [websiteStatus, setWebsiteStatus] = useState<WebsiteStatusData | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [intelligenceError, setIntelligenceError] = useState<string | null>(null);
  const [domState, setDomState] = useState<DomInspectionUiState>({
    status: 'idle',
    elementsCount: null,
    error: null,
  });

  const lastSentFingerprintRef = useRef<string | null>(null);
  const statusLoadedForDomainRef = useRef<string | null>(null);

  const handlePotentialRuntimeFailure = useCallback((errorText: string): boolean => {
    if (
      isExtensionContextInvalidated() ||
      errorText === RUNTIME_INVALIDATED_ERROR ||
      errorText.toLowerCase().includes('extension context invalidated')
    ) {
      setRuntimeError(RUNTIME_INVALIDATED_ERROR);
      return true;
    }
    return false;
  }, []);

  const loadWebsiteStatus = useCallback(async () => {
    if (!detection.isSupported || !detection.hostname) {
      return;
    }

    if (onFetchWebsiteStatus === fetchWebsiteStatus) {
      const unavailable = getRuntimeUnavailableReason();
      if (unavailable) {
        setRuntimeError(unavailable);
        return;
      }
    }

    setIsLoadingStatus(true);
    setIntelligenceError(null);
    setRuntimeError(null);
    try {
      const result = await onFetchWebsiteStatus(detection.hostname);
      if (result.ok) {
        setWebsiteStatus(result.data);
      } else if (!handlePotentialRuntimeFailure(result.error)) {
        setIntelligenceError(result.error);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to load website status.';
      if (!handlePotentialRuntimeFailure(msg)) {
        setIntelligenceError(msg);
      }
    } finally {
      setIsLoadingStatus(false);
    }
  }, [
    detection.hostname,
    detection.isSupported,
    handlePotentialRuntimeFailure,
    onFetchWebsiteStatus,
  ]);

  const runDomInspection = useCallback(
    async (forceSubmit: boolean, precomputedReport?: DomInspectionReport) => {
      if (!detection.isSupported) {
        return;
      }

      if (forceSubmit && onSendDomInspection === sendWebsiteDomInspection) {
        const unavailable = getRuntimeUnavailableReason();
        if (unavailable) {
          setRuntimeError(unavailable);
          return;
        }
      }

      const report = precomputedReport ?? inspectSupportedPageDom(document);
      if (!report) {
        return;
      }

      if (!forceSubmit && lastSentFingerprintRef.current === report.fingerprint) {
        return;
      }

      lastSentFingerprintRef.current = report.fingerprint;
      setDomState((prev) => ({ ...prev, status: 'inspecting', error: null }));

      try {
        const result = await onSendDomInspection(report);
        if (result.ok) {
          setDomState({
            status: 'synced',
            elementsCount: result.data.elementsStored,
            error: null,
          });
          setWebsiteStatus((prev) =>
            prev ? { ...prev, elementsCount: result.data.elementsStored } : prev,
          );
        } else {
          if (forceSubmit && handlePotentialRuntimeFailure(result.error)) {
            setDomState({ status: 'error', elementsCount: null, error: null });
          } else if (forceSubmit) {
            setDomState({
              status: 'error',
              elementsCount: null,
              error: result.error,
            });
          } else {
            setDomState({
              status: 'idle',
              elementsCount: report.elements.length,
              error: null,
            });
          }
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'DOM inspection failed.';
        if (forceSubmit && handlePotentialRuntimeFailure(msg)) {
          setDomState({ status: 'error', elementsCount: null, error: null });
        } else {
          setDomState({
            status: forceSubmit ? 'error' : 'idle',
            elementsCount: null,
            error: forceSubmit ? msg : null,
          });
        }
      }
    },
    [detection.isSupported, handlePotentialRuntimeFailure, onSendDomInspection],
  );

  // Load status when panel opens on a supported site
  useEffect(() => {
    if (!isOpen || !detection.isSupported) {
      return;
    }
    if (isExtensionContextInvalidated()) {
      setRuntimeError(RUNTIME_INVALIDATED_ERROR);
      return;
    }
    if (statusLoadedForDomainRef.current !== detection.hostname) {
      if (isExtensionContextValid() || onFetchWebsiteStatus !== fetchWebsiteStatus) {
        statusLoadedForDomainRef.current = detection.hostname;
        void loadWebsiteStatus();
      }
    }
  }, [
    detection.hostname,
    detection.isSupported,
    isOpen,
    loadWebsiteStatus,
    onFetchWebsiteStatus,
  ]);

  // Passive DOM inspection + significant-change observer on supported sites only
  useEffect(() => {
    if (!enableAutoDomInspection || !detection.isSupported) {
      return;
    }
    if (!isExtensionContextValid() && onSendDomInspection === sendWebsiteDomInspection) {
      return;
    }

    void runDomInspection(false);

    const stopObserving = observeSupportedDomChanges((report) => {
      void runDomInspection(false, report);
    });

    return () => {
      stopObserving();
    };
  }, [
    detection.isSupported,
    enableAutoDomInspection,
    onSendDomInspection,
    runDomInspection,
  ]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleDiscover = useCallback(async () => {
    if (isDiscovering || !detection.isSupported) {
      return;
    }
    if (onDiscoverWebsite === triggerWebsiteDiscovery) {
      const unavailable = getRuntimeUnavailableReason();
      if (unavailable) {
        setRuntimeError(unavailable);
        return;
      }
    }

    setIsDiscovering(true);
    setIntelligenceError(null);
    setRuntimeError(null);
    try {
      const result = await onDiscoverWebsite(detection.hostname);
      if (result.ok) {
        setWebsiteStatus((prev) => ({
          domain: result.data.domain,
          discoveryCompleted: result.data.pagesDiscovered > 0,
          lastCrawledAt: result.data.lastCrawledAt,
          totalPages: result.data.pagesDiscovered,
          cacheStatus: 'valid',
          cacheExpiresAt: result.data.cacheExpiresAt,
          categories: result.data.categories,
          elementsCount: prev?.elementsCount ?? 0,
        }));
      } else if (!handlePotentialRuntimeFailure(result.error)) {
        setIntelligenceError(result.error);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Discovery failed.';
      if (!handlePotentialRuntimeFailure(msg)) {
        setIntelligenceError(msg);
      }
    } finally {
      setIsDiscovering(false);
    }
  }, [
    detection.hostname,
    detection.isSupported,
    handlePotentialRuntimeFailure,
    isDiscovering,
    onDiscoverWebsite,
  ]);

  const handleRefresh = useCallback(async () => {
    if (isDiscovering || !detection.isSupported) {
      return;
    }
    if (onRefreshWebsite === triggerWebsiteRefresh) {
      const unavailable = getRuntimeUnavailableReason();
      if (unavailable) {
        setRuntimeError(unavailable);
        return;
      }
    }

    setIsDiscovering(true);
    setIntelligenceError(null);
    setRuntimeError(null);
    try {
      const result = await onRefreshWebsite(detection.hostname);
      if (result.ok) {
        setWebsiteStatus((prev) => ({
          domain: result.data.domain,
          discoveryCompleted: result.data.pagesDiscovered > 0,
          lastCrawledAt: result.data.lastCrawledAt,
          totalPages: result.data.pagesDiscovered,
          cacheStatus: 'valid',
          cacheExpiresAt: result.data.cacheExpiresAt,
          categories: result.data.categories,
          elementsCount: prev?.elementsCount ?? 0,
        }));
      } else if (!handlePotentialRuntimeFailure(result.error)) {
        setIntelligenceError(result.error);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Refresh failed.';
      if (!handlePotentialRuntimeFailure(msg)) {
        setIntelligenceError(msg);
      }
    } finally {
      setIsDiscovering(false);
    }
  }, [
    detection.hostname,
    detection.isSupported,
    handlePotentialRuntimeFailure,
    isDiscovering,
    onRefreshWebsite,
  ]);

  const handleSubmitIntent = useCallback(
    async (intent: string) => {
      if (isSending) {
        return;
      }

      const useLegacyMock =
        typeof onSendMessage === 'function' && onInterpretIntent === submitAgentInterpret;

      if (!useLegacyMock && onInterpretIntent === submitAgentInterpret) {
        const unavailable = getRuntimeUnavailableReason();
        if (unavailable) {
          setRuntimeError(unavailable);
          return;
        }
      }

      setIsSending(true);
      setLoadingStage('Understanding request...');
      setInterpretResult(null);
      setBackendResponse(null);
      setErrorMessage(null);
      setAiUnavailableMessage(null);
      setRuntimeError(null);

      const stageTimer = setTimeout(() => {
        setLoadingStage('Retrieving website context & planning workflow...');
      }, 350);

      try {
        if (useLegacyMock) {
          const legacyResult = await onSendMessage(intent, detection.hostname);
          if (legacyResult.ok) {
            setBackendResponse(legacyResult.data);
            setInterpretResult(null);
            setIntentInput('');
          } else if (!handlePotentialRuntimeFailure(legacyResult.error)) {
            setErrorMessage(legacyResult.error);
          }
          return;
        }

        const currentUrl =
          typeof window !== 'undefined' ? window.location.href : undefined;
        lastSubmittedPromptRef.current = intent.trim();
        const result = await onInterpretIntent(intent, detection.hostname, currentUrl);

        if (result.ok) {
          setInterpretResult(result.data);
          setExecutionState(null);
          void clearExecutionState();
          setBackendResponse(null);
          setIntentInput('');
        } else if (!handlePotentialRuntimeFailure(result.error)) {
          if (
            result.errorCode === 'AI_SERVICE_UNAVAILABLE' ||
            result.errorCode === 'AI_TIMEOUT' ||
            result.error.toLowerCase().includes('workers ai')
          ) {
            setAiUnavailableMessage(result.error);
          } else {
            setErrorMessage(result.error);
          }
        }
      } catch (error) {
        const msg =
          error instanceof Error
            ? error.message
            : 'An unexpected error occurred while contacting the backend.';
        if (!handlePotentialRuntimeFailure(msg)) {
          setErrorMessage(msg);
        }
      } finally {
        clearTimeout(stageTimer);
        setLoadingStage(null);
        setIsSending(false);
      }
    },
    [
      detection.hostname,
      handlePotentialRuntimeFailure,
      isSending,
      onInterpretIntent,
      onSendMessage,
    ],
  );

  const reinspectDomForRecovery = useCallback(async (): Promise<string[] | null> => {
    if (!detection.isSupported) {
      return null;
    }
    const report = inspectSupportedPageDom(document);
    if (!report) {
      return null;
    }
    try {
      const res = await onSendDomInspection(report);
      if (res.ok) {
        setDomState({
          status: 'synced',
          elementsCount: res.data.elementsStored,
          error: null,
        });
      }
    } catch {
      // Return live selectors even if sync fails
    }
    return report.elements.map((e) => e.selector);
  }, [detection.isSupported, onSendDomInspection]);

  const loadAuditHistory = useCallback(async () => {
    if (!detection.isSupported || !detection.hostname) {
      return;
    }
    if (!isExtensionContextValid()) {
      return;
    }
    setIsLoadingHistory(true);
    try {
      const res = await fetchExecutionHistory(detection.hostname, 10);
      if (res.ok) {
        setAuditHistory(res.data.executions);
      }
    } finally {
      setIsLoadingHistory(false);
    }
  }, [detection.hostname, detection.isSupported]);

  const runExecution = useCallback(
    async (confirmSensitiveActions: boolean) => {
      const targetWorkflow = interpretResult?.workflow ?? executionState?.workflow;
      if (!targetWorkflow) {
        return;
      }

      if (!onExecuteWorkflow) {
        const unavailable = getRuntimeUnavailableReason();
        if (unavailable) {
          setRuntimeError(unavailable);
          return;
        }
      }

      executionCancelledRef.current = false;
      const handleProgress = (nextState: WorkflowExecutionState) => {
        setExecutionState(nextState);
      };

      try {
        if (onExecuteWorkflow) {
          await onExecuteWorkflow(targetWorkflow, handleProgress, confirmSensitiveActions);
          return;
        }

        await startWorkflowExecution(
          targetWorkflow,
          handleProgress,
          {
            doc: document,
            currentHref: window.location.href,
            originalRequest: lastSubmittedPromptRef.current || undefined,
            detectedIntent: interpretResult?.intent,
            authorizeExecution: requestWorkflowExecution,
            reportExecutionLog: reportWorkflowExecutionLog,
            reinspectDom: reinspectDomForRecovery,
            persistState: saveExecutionState,
            isCancelled: () => executionCancelledRef.current,
          },
          confirmSensitiveActions,
        );
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Browser execution failed unexpectedly.';
        const now = new Date().toISOString();
        setExecutionState((prev) => ({
          executionId: prev?.executionId ?? `exec_err_${Date.now().toString(36)}`,
          workflowId: targetWorkflow.workflowId,
          domain: detection.hostname.replace(/^www\./, ''),
          workflow: targetWorkflow,
          status: 'Failed',
          currentStepIndex: prev?.currentStepIndex ?? 0,
          awaitingNavigationTo: null,
          allowedUrls: prev?.allowedUrls ?? [],
          allowedSelectors: prev?.allowedSelectors ?? [],
          discoveredPages: prev?.discoveredPages ?? [],
          steps: prev?.steps ?? [],
          logs: [
            ...(prev?.logs ?? []),
            {
              stepNumber: prev?.currentStepIndex ?? 0,
              action: 'execution_error',
              status: 'Failed',
              result: 'Execution stopped',
              failureReason: message,
              timestamp: now,
            },
          ],
          extractedResults: prev?.extractedResults ?? [],
          confirmationPrompt: null,
          summary: 'Execution failed before completion.',
          errorMessage: message,
          startedAt: prev?.startedAt ?? now,
          updatedAt: now,
        }));
      }
    },
    [
      detection.hostname,
      executionState?.workflow,
      interpretResult?.intent,
      interpretResult?.workflow,
      onExecuteWorkflow,
      reinspectDomForRecovery,
    ],
  );

  const handleExecuteWorkflow = useCallback(() => {
    if (executionState?.status === 'Running' || executionState?.status === 'Pending') {
      return;
    }
    void runExecution(false);
  }, [executionState?.status, runExecution]);

  const handleConfirmSensitiveExecution = useCallback(() => {
    void runExecution(true);
  }, [runExecution]);

  const handleCancelExecution = useCallback(() => {
    executionCancelledRef.current = true;
  }, []);

  const handleRejectConfirmation = useCallback(async () => {
    if (!executionState) {
      return;
    }
    const nowIso = new Date().toISOString();
    const rejectedApprovals = [
      ...(executionState.approvals ?? []),
      {
        type: 'sensitive_confirmation' as const,
        decision: 'rejected' as const,
        reason: 'User declined confirmation for sensitive workflow action.',
        timestamp: nowIso,
      },
    ];
    const rejectedLogs = [
      ...executionState.logs,
      {
        stepNumber: 0,
        action: 'user_confirmation',
        status: 'Failed' as const,
        result: 'User rejected sensitive action',
        failureReason: 'Execution cancelled by user prior to sensitive action.',
        timestamp: nowIso,
      },
    ];
    const rejectedState: WorkflowExecutionState = {
      ...executionState,
      status: 'Failed',
      confirmationPrompt: null,
      summary: 'Cancelled/Rejected by user.',
      errorMessage: 'Execution was rejected by user confirmation check.',
      approvals: rejectedApprovals,
      logs: rejectedLogs,
      updatedAt: nowIso,
    };
    setExecutionState(rejectedState);
    await clearExecutionState();
    if (isExtensionContextValid()) {
      await reportWorkflowExecutionLog({
        executionId: rejectedState.executionId,
        domain: rejectedState.domain,
        status: 'Failed',
        summary: rejectedState.summary,
        errorMessage: rejectedState.errorMessage,
        logs: rejectedLogs,
        extractedResults: rejectedState.extractedResults,
        approvals: rejectedApprovals,
        verificationResults: rejectedState.verificationResults,
        recoveryAttempts: rejectedState.recoveryAttempts,
      }).catch(() => {});
    }
  }, [executionState]);

  const handleClearExecution = useCallback(() => {
    setExecutionState(null);
    void clearExecutionState();
  }, []);

  const handleApproveNavigateAndInspect = useCallback(
    async (action: ClarificationActionRequired) => {
      if (!detection.isSupported) {
        return;
      }

      let parsedTarget: URL;
      try {
        parsedTarget = new URL(action.targetUrl);
      } catch {
        setErrorMessage('Invalid inspection target URL.');
        return;
      }

      const targetSupport = detectWebsiteSupport(
        parsedTarget.hostname,
        parsedTarget.protocol,
      );
      if (!targetSupport.isSupported || !targetSupport.isHttpProtocol) {
        setErrorMessage('Refusing inspection navigation to unsupported domain.');
        return;
      }

      const canonicalDomain = detection.hostname.replace(/^www\./, '');
      const currentPath = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
      const targetPath = (parsedTarget.pathname || '/').replace(/\/+$/, '') || '/';

      await savePendingInspection({
        domain: canonicalDomain,
        targetUrl: parsedTarget.href,
        originalMessage: action.originalMessage,
        createdAt: new Date().toISOString(),
      });

      if (currentPath === targetPath) {
        await runDomInspection(true);
        await clearPendingInspection();
        await handleSubmitIntent(action.originalMessage);
        return;
      }

      onNavigateToUrl(parsedTarget.href);
    },
    [
      detection.hostname,
      detection.isSupported,
      handleSubmitIntent,
      onNavigateToUrl,
      runDomInspection,
    ],
  );

  // Resume pending inspection after navigating to the requested category page
  useEffect(() => {
    if (!detection.isSupported || pendingInspectionResumedRef.current) {
      return;
    }
    pendingInspectionResumedRef.current = true;

    void loadPendingInspection().then(async (pending) => {
      if (!pending) {
        return;
      }
      const canonicalDomain = detection.hostname.replace(/^www\./, '');
      if (pending.domain !== canonicalDomain) {
        return;
      }

      let targetPath = '/';
      try {
        targetPath = (new URL(pending.targetUrl).pathname || '/').replace(/\/+$/, '') || '/';
      } catch {
        return;
      }
      const currentPath = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
      if (currentPath !== targetPath) {
        return;
      }

      await clearPendingInspection();
      await runDomInspection(true);
      await handleSubmitIntent(pending.originalMessage);
    });
  }, [detection.hostname, detection.isSupported, handleSubmitIntent, runDomInspection]);

  // Resume active cross-page execution after navigation on supported sites
  useEffect(() => {
    if (!detection.isSupported || executionResumedRef.current || onExecuteWorkflow) {
      return;
    }
    executionResumedRef.current = true;

    void loadExecutionState().then((saved) => {
      if (!saved || saved.domain !== detection.hostname.replace(/^www\./, '')) {
        return;
      }
      if (saved.status === 'Running') {
        executionCancelledRef.current = false;
        void resumeWorkflowExecution(
          saved,
          (nextState) => {
            setExecutionState(nextState);
          },
          {
            doc: document,
            currentHref: window.location.href,
            authorizeExecution: requestWorkflowExecution,
            reportExecutionLog: reportWorkflowExecutionLog,
            reinspectDom: reinspectDomForRecovery,
            persistState: saveExecutionState,
            isCancelled: () => executionCancelledRef.current,
          },
        ).catch((error) => {
          const message =
            error instanceof Error ? error.message : 'Failed to resume browser execution.';
          setExecutionState({
            ...saved,
            status: 'Failed',
            awaitingNavigationTo: null,
            summary: 'Failed to resume browser execution.',
            errorMessage: message,
            updatedAt: new Date().toISOString(),
          });
        });
      } else {
        setExecutionState(saved);
      }
    });
  }, [detection.hostname, detection.isSupported, onExecuteWorkflow]);

  const showFullPanel = isOpen && !isMinimized;
  const showMinimizedBar = isOpen && isMinimized && detection.isSupported;

  return (
    <div
      data-testid="webintentos-widget-container"
      className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 flex flex-col items-end gap-3 pointer-events-none select-none"
    >
      {/* Expanded Assistant or Unsupported Interface */}
      {showFullPanel &&
        (detection.isSupported ? (
          <SupportedAssistantPanel
            detection={detection}
            intentInput={intentInput}
            isSending={isSending}
            loadingStage={loadingStage}
            interpretResult={interpretResult}
            executionState={executionState}
            backendResponse={backendResponse}
            errorMessage={errorMessage}
            aiUnavailableMessage={aiUnavailableMessage}
            runtimeError={runtimeError}
            websiteStatus={websiteStatus}
            isLoadingStatus={isLoadingStatus}
            isDiscovering={isDiscovering}
            intelligenceError={intelligenceError}
            domState={domState}
            onDiscoverWebsite={() => {
              void handleDiscover();
            }}
            onRefreshWebsite={() => {
              void handleRefresh();
            }}
            onInspectDom={() => {
              void runDomInspection(true);
            }}
            onExecuteWorkflow={handleExecuteWorkflow}
            onApproveNavigateAndInspect={(action) => {
              void handleApproveNavigateAndInspect(action);
            }}
            onConfirmSensitiveExecution={handleConfirmSensitiveExecution}
            onRejectConfirmation={() => {
              void handleRejectConfirmation();
            }}
            onCancelExecution={handleCancelExecution}
            onClearExecution={handleClearExecution}
            auditHistory={auditHistory}
            isLoadingHistory={isLoadingHistory}
            onRefreshHistory={() => {
              void loadAuditHistory();
            }}
            onIntentInputChange={(value) => {
              setIntentInput(value);
              if (errorMessage) {
                setErrorMessage(null);
              }
              if (aiUnavailableMessage) {
                setAiUnavailableMessage(null);
              }
            }}
            onSubmitIntent={(intent) => {
              void handleSubmitIntent(intent);
            }}
            onClose={onClose}
            onMinimize={onMinimize}
          />
        ) : (
          <UnsupportedSitePanel detection={detection} onClose={onClose} />
        ))}

      {/* Minimized Pill (supported sites) */}
      {showMinimizedBar && (
        <div
          data-testid="minimized-bar"
          className="webintentos-panel-enter pointer-events-auto flex items-center gap-2.5 pl-3 pr-2 py-2 rounded-full bg-white border border-slate-200 shadow-widget"
        >
          <BrandLogo size="sm" showText={false} />
          <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">
            {EXTENSION_NAME}
          </span>
          <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
            Minimized
          </span>
          <button
            type="button"
            onClick={onRestore}
            aria-label="Restore panel"
            title="Restore"
            className="p-1.5 rounded-full text-slate-600 hover:text-indigo-700 hover:bg-indigo-50 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            title="Close"
            className="p-1.5 rounded-full text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Floating Launcher Icon */}
      <button
        type="button"
        onClick={isMinimized && isOpen ? onRestore : onToggleOpen}
        aria-label={isOpen ? `Close ${EXTENSION_NAME}` : `Open ${EXTENSION_NAME}`}
        aria-expanded={showFullPanel}
        data-testid="floating-launcher-button"
        title={EXTENSION_NAME}
        className="pointer-events-auto group relative flex items-center justify-center w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-600 via-indigo-500 to-violet-600 text-white shadow-launcher hover:scale-105 active:scale-95 transition-all duration-200 ease-out focus:outline-none focus:ring-4 focus:ring-indigo-500/30"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={`w-6 h-6 transition-transform duration-200 ${showFullPanel ? 'rotate-12 scale-95' : 'group-hover:rotate-6'
            }`}
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path
            d="M4.5 5.5L19.5 11.2L12.6 13.7L10.1 20.5L4.5 5.5Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="rgba(255,255,255,0.2)"
          />
          <circle cx="17.5" cy="5.5" r="1.75" fill="currentColor" />
        </svg>

        {/* Status Indicator Dot */}
        <span
          aria-hidden="true"
          className={`absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-white ${detection.isSupported ? 'bg-emerald-500' : 'bg-amber-400'
            }`}
        />
      </button>
    </div>
  );
};
