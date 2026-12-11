import React from 'react';
import {
  FileSearch, Sparkles, Scale, Building2, Terminal, Settings as SettingsIcon,
  BookOpen, ShieldCheck, ChevronRight, X, Cpu, CheckCircle2, UserCircle, ClipboardCheck, LayoutDashboard
} from 'lucide-react';
import { IUserProfile } from '../lib/types/tender';
import tenderAgentLogo from '../assets/tenderagentlogo.png';

export type TabKey = 'analyzer' | 'discovery' | 'finetuning' | 'calculator' | 'readiness' | 'vault' | 'sbd' | 'tracing' | 'settings' | 'account' | 'admin';

interface SidebarProps {
  activeTab: TabKey;
  setActiveTab: (tab: TabKey) => void;
  isOpen: boolean;
  onCloseMobile: () => void;
  isDarkMode: boolean;
  /** Server-derived operator flag: shows the administration section. */
  isAdmin?: boolean;
  operationsMode?: boolean;
  toolsLocked?: boolean;
  /** The account has not been read yet: show a loading state, never a lock. */
  accessPending?: boolean;
  onSwitchWorkspace?: () => void;
  userProfile: IUserProfile;
  isProcessing?: boolean;
  isSampleProfile?: boolean;
}

interface NavItem {
  key: TabKey;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  count?: string;
  status?: string;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  isOpen,
  onCloseMobile,
  isDarkMode,
  isAdmin = false,
  operationsMode = false,
  toolsLocked = false,
  accessPending = false,
  onSwitchWorkspace,
  userProfile,
  isSampleProfile,
  isProcessing
}) => {
  const [logoError, setLogoError] = React.useState(false);

  const navSections: NavSection[] = [
    {
      title: 'RFP WORKFLOW',
      items: [
        {
          key: 'analyzer' as TabKey,
          label: 'RFP Analyzer',
          description: 'Document ingestion & compliance',
          icon: FileSearch,
          badge: isProcessing ? 'Running' : undefined
        },
        {
          key: 'discovery' as TabKey,
          label: 'eTender Feed',
          description: 'etenders.gov.za & WCG',
          icon: Sparkles
        },
        {
          key: 'readiness' as TabKey,
          label: 'Bid Readiness',
          description: 'Sourced requirement checklist',
          icon: ClipboardCheck
        },
        {
          key: 'calculator' as TabKey,
          label: '80/20 & 90/10 Math',
          description: 'PPPFA preference formula',
          icon: Scale
        }
      ]
    },
    {
      title: 'COMPLIANCE & TOOLS',
      items: [
        {
          key: 'vault' as TabKey,
          label: 'SME Profile Vault',
          description: 'CSD, SARS, B-BBEE, CIDB',
          icon: Building2,
          status: userProfile.csdNumber ? 'On file' : 'Not set up'
        },
        {
          key: 'sbd' as TabKey,
          label: 'SBD Returnables Guide',
          description: 'SBD 1, 4, 6.1 templates',
          icon: BookOpen
        },
      ]
    },
    {
      title: 'ACCOUNT',
      items: [
        {
          key: 'account' as TabKey,
          label: 'Account',
          description: 'Profile & subscription',
          icon: UserCircle
        }
      ]
    }
  ];

  // Operator-only surface. Server enforces requireAdmin on the underlying
  // endpoints; this section is presentation, not the security boundary.
  const adminSection: NavSection = {
    title: 'ADMINISTRATION',
    items: [
      {
        key: 'admin' as TabKey,
        label: 'Operations dashboard',
        description: 'Users, access & notifications',
        icon: LayoutDashboard
      },
      {
        key: 'finetuning' as TabKey,
        label: 'LLM Fine-Tuning',
        description: 'Llama 3.1 & Gemma 2 Studio',
        icon: Cpu,
        badge: 'LoRA'
      },
      {
        key: 'tracing' as TabKey,
        label: 'Sentry Agent Traces',
        description: 'Live transaction spans',
        icon: Terminal
      },
      {
        key: 'settings' as TabKey,
        label: 'Platform Settings',
        description: 'AI engine, POPIA, VAT rate',
        icon: SettingsIcon
      }
    ]
  };

  const visibleSections = isAdmin ? operationsMode ? [adminSection, { title:'OPERATOR ACCOUNT',items:navSections[2].items.map(item => ({...item,description:'Sign-in & role details'})) }] : [...navSections,adminSection] : navSections;

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm lg:hidden"
        />
      )}

      {/* Sidebar Container */}
      <aside className={`fixed top-0 bottom-0 left-0 z-50 w-80 flex flex-col transition-transform duration-200 ease-in-out lg:static lg:translate-x-0 ${isOpen ? 'translate-x-0' : '-translate-x-full'
        } ${isDarkMode
          ? 'bg-slate-950 border-r border-slate-800 text-slate-100'
          : 'bg-white border-r border-slate-200 text-slate-800 shadow-sm'
        }`}>

        {/* Top Brand Header */}
        <div className={`relative min-h-[92px] px-4 py-3 flex items-center justify-between border-b ${isDarkMode ? 'border-slate-800/80 bg-slate-950' : 'border-slate-200/80 bg-white'
          }`}>
          <div className="flex items-center justify-start w-full pr-8">
            {!logoError ? (
              <div className={`p-1.5 rounded-xl ${isDarkMode ? 'bg-white/95 shadow-sm' : 'bg-transparent'} flex items-center justify-center max-w-[230px]`}>
                <img
                  src={tenderAgentLogo}
                  alt="TenderAgent Logo"
                  className="h-14 sm:h-16 w-auto object-contain transition-transform hover:scale-105 duration-200"
                  onError={() => setLogoError(true)}
                />
              </div>
            ) : (
              <div className="flex items-center gap-2.5 py-1">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-600 to-emerald-800 flex items-center justify-center text-white font-bold text-lg shadow-md">
                  🇿🇦
                </div>
                <div>
                  <div className="font-extrabold text-base tracking-tight flex items-center gap-1">
                    <span className="text-emerald-600">Tender</span>
                    <span className={isDarkMode ? 'text-white' : 'text-slate-900'}>Agent</span>
                  </div>
                  <div className="text-[10px] text-slate-400 font-medium">SA Procurement AI</div>
                </div>
              </div>
            )}
          </div>

          <button
            onClick={onCloseMobile}
            aria-label="Close navigation sidebar"
            className={`p-1.5 rounded-lg lg:hidden absolute top-3.5 right-3 ${isDarkMode ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
              }`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Sections */}
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          {visibleSections.map((sec, sIdx) => (
            <div key={sIdx} className="space-y-1">
              <div className={`px-3 text-[10px] font-semibold uppercase tracking-wider ${isDarkMode ? 'text-slate-500' : 'text-slate-400'
                } mb-2`}>
                {sec.title}
              </div>

              {sec.items.map((item) => {
                const Icon = item.icon;
                const locked = toolsLocked && !['vault', 'account'].includes(item.key);
                const pending = Boolean(accessPending) && !['vault', 'account'].includes(item.key);
                const isActive = activeTab === item.key;

                return (
                  <button
                    key={item.key}
                    disabled={locked}
                    title={locked ? (pending ? 'Checking your access' : 'Activate access in Account to unlock this tool') : undefined}
                    onClick={() => {
                      setActiveTab(item.key);
                      onCloseMobile();
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center justify-between transition-all text-xs font-medium disabled:opacity-40 disabled:cursor-not-allowed ${isActive
                        ? isDarkMode
                          ? 'bg-slate-800 text-emerald-400 shadow-sm border border-slate-700/80'
                          : 'bg-emerald-50 text-emerald-800 shadow-sm border border-emerald-200'
                        : isDarkMode
                          ? 'text-slate-300 hover:bg-slate-900 hover:text-white'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                  >
                    <div className="flex items-center gap-3">
                      <Icon className={`w-4 h-4 shrink-0 ${isActive
                          ? isDarkMode ? 'text-emerald-400' : 'text-emerald-700'
                          : isDarkMode ? 'text-slate-400' : 'text-slate-500'
                        }`} />
                      <div>
                        <div className="leading-snug">{item.label}</div>
                        <div className={`text-[10px] ${isActive
                            ? isDarkMode ? 'text-slate-400' : 'text-emerald-600'
                            : isDarkMode ? 'text-slate-500' : 'text-slate-400'
                          }`}>
                          {pending ? 'Checking access' : locked ? 'Locked - activate in Account' : item.description}
                        </div>
                      </div>
                    </div>

                    {item.badge && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 font-mono animate-pulse">
                        {item.badge}
                      </span>
                    )}
                    {item.count && (
                      <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${isDarkMode ? 'bg-slate-900 text-slate-400' : 'bg-slate-200 text-slate-700'
                        }`}>
                        {item.count}
                      </span>
                    )}
                    {item.status && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded font-mono font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-400">
                        {item.status}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Bottom Section: Profile */}
        <div className={`p-4 border-t ${isDarkMode ? 'border-slate-800/80 bg-slate-950/60' : 'border-slate-200/80 bg-slate-50/70'
          } space-y-3`}>

          {isAdmin && <button onClick={() => { onSwitchWorkspace?.(); onCloseMobile(); }} className="w-full text-left p-2.5 rounded-lg border text-xs font-medium bg-white">{operationsMode ? 'Open customer workspace' : 'Return to operations'}</button>}
          {/* Customer profile is optional and separate from operations. */}
          {!operationsMode && <button
            onClick={() => { setActiveTab('vault'); onCloseMobile(); }}
            className={`w-full text-left p-2.5 rounded-lg border text-xs transition-colors ${isDarkMode ? 'bg-slate-900/80 border-slate-800 hover:bg-slate-900' : 'bg-white border-slate-200 hover:border-emerald-300'
              }`}
          >
            {userProfile.companyName ? (
              <>
                <div className="flex items-center justify-between mb-1">
                  <span className={`font-semibold truncate max-w-[160px] ${isDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>
                    {userProfile.companyName}
                  </span>
                  {userProfile.bbbeeLevel ? (
                    <span className="text-[9px] font-mono text-emerald-600 font-bold">
                      Lvl {userProfile.bbbeeLevel}
                    </span>
                  ) : null}
                </div>
                <div className={`text-[10px] ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                  CSD: {userProfile.csdNumber || 'not captured yet'}
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between">
                <span className={`font-semibold ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
                  Set up your company profile
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-emerald-600" />
              </div>
            )}
          </button>}


        </div>

      </aside>
    </>
  );
};
