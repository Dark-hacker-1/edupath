import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { loadLearnerWorkspace, updateUserProfile, upsertSkill } from './lib/db';
import { fetchSession, signOutRequest, type SessionUser } from './lib/auth';
import { clearLocalData, disableSync, enableSync, flushNow, setSessionExpiredHandler, syncFromAccount } from './lib/sync';
import { AuthPage } from './components/AuthPage';
import { LandingPage } from './components/LandingPage';
import { OnboardingWizard } from './components/OnboardingWizard';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ThemeProvider, useTheme } from './components/ThemeProvider';
import { AppShell } from './components/AppShell';
import { DashboardView } from './components/modules/DashboardView';
import { EdupathAIChat } from './components/modules/EdupathAIChat';
import { RoadmapAndSkillsView } from './components/modules/RoadmapAndSkillsView';
import { ResourceCenterView } from './components/modules/ResourceCenterView';
import { SchedulePlannerView } from './components/modules/SchedulePlannerView';
import { PracticeLabView } from './components/modules/PracticeLabView';
import { ProjectsWorkspaceView } from './components/modules/ProjectsWorkspaceView';
import { AnalyticsView } from './components/modules/AnalyticsView';
import { LearningHistoryView } from './components/modules/LearningHistoryView';
import { NotificationsView } from './components/modules/NotificationsView';
import { HelpSupportView } from './components/modules/HelpSupportView';
import { ProfileView } from './components/modules/ProfileView';
import { SettingsView } from './components/modules/SettingsView';
import type { LearnerWorkspaceData, NavSection, UserProfile } from './types/edupath';

const LOCAL_UID = 'local_learner';

const EMPTY_WORKSPACE: LearnerWorkspaceData = {
  profile: null,
  skills: [],
  documents: [],
  roadmaps: [],
  objectives: [],
  savedResources: [],
  tasks: [],
  activities: [],
  assessments: [],
  projects: [],
  achievements: [],
  notifications: [],
  conversations: [],
  settings: null,
};

function EdupathApp() {
  const { setPreference } = useTheme();
  const [workspace, setWorkspace] = useState<LearnerWorkspaceData>(EMPTY_WORKSPACE);
  const [authStatus, setAuthStatus] = useState<'checking' | 'signed-out' | 'syncing' | 'signed-in'>('checking');
  const [authUser, setAuthUser] = useState<SessionUser | null>(null);
  const [authNotice, setAuthNotice] = useState('');
  const startedRef = useRef(false);
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [pendingAiPrompt, setPendingAiPrompt] = useState<string | null>(null);
  const [hasEntered, setHasEntered] = useState<boolean>(() => {
    try {
      return localStorage.getItem('edupath_entered') === '1';
    } catch {
      return false;
    }
  });

  const refreshWorkspace = useCallback(async () => {
    const ws = await loadLearnerWorkspace(LOCAL_UID);
    setWorkspace(ws);
    if (ws.settings?.theme) {
      setPreference(ws.settings.theme);
    }
  }, [setPreference]);

  const openSession = useCallback(
    async (user: SessionUser) => {
      setAuthUser(user);
      setAuthStatus('syncing');
      try {
        await syncFromAccount();
        enableSync();
        await refreshWorkspace();
        setAuthStatus('signed-in');
      } catch (err) {
        disableSync();
        setAuthNotice(err instanceof Error ? err.message : 'Could not load your account. Please try again.');
        setAuthUser(null);
        setAuthStatus('signed-out');
      }
    },
    [refreshWorkspace],
  );

  useEffect(() => {
    setSessionExpiredHandler(() => {
      disableSync();
      setAuthUser(null);
      setAuthNotice('Your session has ended. Please sign in again.');
      setAuthStatus('signed-out');
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    fetchSession()
      .then((user) => {
        if (user) void openSession(user);
        else setAuthStatus('signed-out');
      })
      .catch(() => {
        setAuthNotice('Cannot reach the server. Check your connection and try again.');
        setAuthStatus('signed-out');
      });
  }, [openSession]);

  const signOut = async () => {
    try {
      await flushNow();
    } catch {
      setAuthNotice('Some changes are not saved yet. Check your connection, then sign out again.');
      return;
    }
    disableSync();
    await signOutRequest().catch(() => undefined);
    clearLocalData();
    setWorkspace(EMPTY_WORKSPACE);
    setActiveSection('dashboard');
    setAuthUser(null);
    setAuthNotice('You have signed out.');
    setAuthStatus('signed-out');
  };

  const enterApp = () => {
    try {
      localStorage.setItem('edupath_entered', '1');
    } catch {
      // Storage unavailable: the landing page will show again next visit.
    }
    setHasEntered(true);
  };

  const completeOnboarding = async (updates: Partial<UserProfile>, seedSkills: string[]) => {
    await updateUserProfile(LOCAL_UID, { ...updates, onboardingCompleted: true });
    for (const name of seedSkills) {
      if (workspace.skills.some((s) => s.name.toLowerCase() === name.toLowerCase())) continue;
      await upsertSkill(LOCAL_UID, {
        name: name.slice(0, 120),
        category: 'Onboarding',
        status: 'self_reported',
        priority: 'medium',
        evidence: 'Added during onboarding.',
        scoringRationale: 'Self-reported. Verify with a Practice Lab assessment.',
        source: 'onboarding',
      });
    }
    await refreshWorkspace();
  };

  const skipOnboarding = async () => {
    await updateUserProfile(LOCAL_UID, { onboardingCompleted: true });
    await refreshWorkspace();
  };

  const handleNavigate = (section: NavSection, aiPrompt?: string) => {
    setActiveSection(section);
    if (aiPrompt) setPendingAiPrompt(aiPrompt);
  };

  if (authStatus === 'checking' || authStatus === 'syncing') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B1120] text-slate-500">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
          <span>{authStatus === 'syncing' ? 'Loading your saved data…' : 'Loading EDUPATH…'}</span>
        </div>
      </div>
    );
  }

  if (authStatus === 'signed-out' && !hasEntered) {
    return <LandingPage onEnterApp={enterApp} />;
  }

  if (authStatus === 'signed-out') {
    return (
      <AuthPage
        notice={authNotice}
        onBack={() => setHasEntered(false)}
        onAuthenticated={(user) => openSession(user)}
      />
    );
  }

  if (workspace.profile && !workspace.profile.onboardingCompleted) {
    return (
      <OnboardingWizard
        profile={workspace.profile}
        onComplete={completeOnboarding}
        onSkip={skipOnboarding}
      />
    );
  }

  const unreadNotifications = workspace.notifications.filter((n) => !n.read).length;

  return (
    <AppShell
      active={activeSection}
      onSelect={setActiveSection}
      profile={workspace.profile}
      unreadNotifications={unreadNotifications}
      onSignOut={signOut}
    >
      {activeSection === 'dashboard' && (
        <DashboardView data={workspace} onNavigate={handleNavigate} />
      )}
      {activeSection === 'ai' && (
        <EdupathAIChat
          uid={LOCAL_UID}
          workspace={workspace}
          initialPrompt={pendingAiPrompt}
          onClearInitialPrompt={() => setPendingAiPrompt(null)}
          onRefreshWorkspace={refreshWorkspace}
        />
      )}
      {activeSection === 'roadmap' && (
        <RoadmapAndSkillsView
          uid={LOCAL_UID}
          workspace={workspace}
          onRefresh={refreshWorkspace}
        />
      )}
      {activeSection === 'resources' && (
        <ResourceCenterView
          uid={LOCAL_UID}
          workspace={workspace}
          customResources={[]}
          onRefresh={refreshWorkspace}
        />
      )}
      {activeSection === 'practice' && (
        <PracticeLabView
          uid={LOCAL_UID}
          workspace={workspace}
          onRefresh={refreshWorkspace}
        />
      )}
      {activeSection === 'projects' && (
        <ProjectsWorkspaceView
          uid={LOCAL_UID}
          workspace={workspace}
          onRefresh={refreshWorkspace}
        />
      )}
      {activeSection === 'schedule' && (
        <SchedulePlannerView
          uid={LOCAL_UID}
          workspace={workspace}
          onRefresh={refreshWorkspace}
        />
      )}
      {activeSection === 'analytics' && <AnalyticsView workspace={workspace} />}
      {activeSection === 'history' && <LearningHistoryView workspace={workspace} />}
      {activeSection === 'notifications' && (
        <NotificationsView
          uid={LOCAL_UID}
          workspace={workspace}
          onRefresh={refreshWorkspace}
        />
      )}
      {activeSection === 'help' && <HelpSupportView uid={LOCAL_UID} />}
      {activeSection === 'profile' && (
        <ProfileView
          uid={LOCAL_UID}
          workspace={workspace}
          onRefresh={refreshWorkspace}
        />
      )}
      {activeSection === 'settings' && (
        <SettingsView
          uid={LOCAL_UID}
          workspace={workspace}
          onRefresh={refreshWorkspace}
        />
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <EdupathApp />
      </ThemeProvider>
    </ErrorBoundary>
  );
}
