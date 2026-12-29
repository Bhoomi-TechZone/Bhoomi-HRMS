import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import api from "../api/axios";
import { useAuth } from "../context/AuthContext";
import { ROUTES, buildSemanticUrl } from "../utils/routeUtils";
import UserAvatar from "./UserAvatar";
import "./Navbar.css";
import {
  LayoutDashboard, Calendar, Megaphone,
  Briefcase, Target, Package, Umbrella,
  Clock, UserCog, Users, FolderOpen,
  FileText, Shield, Wallet,
  Fingerprint, Landmark, Settings, Building2,
  LogOut, User, Menu, X, Handshake, Mail, TrendingUp, Activity, Bell, GitBranch,
  ChevronsLeft, ChevronsRight, Store, Bot, ChevronRight, ChevronDown, Video, Search
} from "lucide-react";

function Navbar() {
  const { user, logout, hasPermission, unreadNotificationsCount, notifications } = useAuth();
  const unreadTaskNotificationsCount = notifications?.filter(n => !n.isRead && n.type === 'Task').length || 0;
  const unreadAnnouncementNotificationsCount = notifications?.filter(n => !n.isRead && n.type === 'Announcement').length || 0;
  const unreadAssignmentNotificationsCount = notifications?.filter(n => !n.isRead && n.type === 'Project').length || 0;
  const unreadLeaveNotificationsCount = notifications?.filter(n => !n.isRead && n.type === 'Leave').length || 0;
  const unreadClientNotificationsCount = notifications?.filter(n => !n.isRead && n.type === 'Client').length || 0;

  // Calculate aggregated notification counts for section headers
  const crmBadgeCount = unreadClientNotificationsCount;
  const hrBadgeCount = unreadLeaveNotificationsCount;
  const projectsBadgeCount = unreadAssignmentNotificationsCount + unreadTaskNotificationsCount;
  const communicationsBadgeCount = unreadAnnouncementNotificationsCount + unreadNotificationsCount;

  const location = useLocation();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const [sidebarSearch, setSidebarSearch] = useState("");
  const [unviewedBroadcasts, setUnviewedBroadcasts] = useState(0);

  // Dropdown states for each section
  const [openSections, setOpenSections] = useState({
    overview: true,
    crm: false,
    hr: false,
    recruitment: false,
    projects: false,
    finance: false,
    resources: false,
    documents: false,
    communications: false,
    administration: false
  });

  const toggleSection = (section) => {
    setOpenSections(prev => ({
      ...prev,
      [section]: !prev[section]
    }));
  };

  const isRouteActive = (canonicalPath, legacyPaths = []) => {
    if (location.pathname === canonicalPath) return "nav-item-active";
    if (canonicalPath === ROUTES.DASHBOARD.OVERVIEW && (location.pathname === "/" || location.pathname === "/dashboard" || location.pathname.startsWith("/dashboard"))) {
      return "nav-item-active";
    }
    if (canonicalPath !== "/" && canonicalPath !== ROUTES.DASHBOARD.OVERVIEW && location.pathname.startsWith(canonicalPath)) {
      return "nav-item-active";
    }
    if (legacyPaths.some((lp) => location.pathname === lp || (lp !== "/" && location.pathname.startsWith(lp)))) {
      return "nav-item-active";
    }
    return "";
  };

  const isAdmin = user?.role?.name === 'Admin';
  const showSectionHeaders = sidebarExpanded || isOpen;

  // Sync body class so all page containers adjust their margin
  useEffect(() => {
    if (sidebarExpanded) {
      document.body.classList.add("sidebar-expanded");
    } else {
      document.body.classList.remove("sidebar-expanded");
    }
    return () => document.body.classList.remove("sidebar-expanded");
  }, [sidebarExpanded]);

  useEffect(() => {
    fetchUnviewedCounts();
    const interval = setInterval(fetchUnviewedCounts, 30000);
    return () => clearInterval(interval);
  }, []);

  const fetchUnviewedCounts = async () => {
    try {
      const broadcastsRes = await api.get("/broadcasts/unviewed/count");
      setUnviewedBroadcasts(broadcastsRes.data.count);
    } catch (error) {
      console.error("Error fetching unviewed counts:", error);
    }
  };

  const handleLinkClick = () => {
    setIsOpen(false);
  };

  const activeSearch = showSectionHeaders ? sidebarSearch.trim().toLowerCase() : "";

  const matchesSearchItem = (item, sectionTitle = "") => {
    if (!activeSearch) return true;
    if (sectionTitle && sectionTitle.toLowerCase().includes(activeSearch)) return true;
    const searchableText = [
      item.label,
      item.title,
      ...(item.keywords || []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return searchableText.includes(activeSearch);
  };

  const filterSectionItems = (items, sectionTitle = "") =>
    items.filter((item) => item.visible !== false && matchesSearchItem(item, sectionTitle));

  const overviewItems = [
    {
      to: buildSemanticUrl(ROUTES.DASHBOARD.OVERVIEW),
      label: "Dashboard",
      title: "Dashboard",
      icon: <LayoutDashboard size={18} />,
      isActive: Boolean(isRouteActive(ROUTES.DASHBOARD.OVERVIEW, ["/"])),
      visible: true,
    },
    {
      to: buildSemanticUrl(ROUTES.OPERATIONS.CALENDAR),
      label: "Calendar",
      title: "Calendar",
      icon: <Calendar size={18} />,
      isActive: Boolean(isRouteActive(ROUTES.OPERATIONS.CALENDAR, ["/calendar"])),
      visible: hasPermission('calendar', 'read'),
    },
  ];

  const recruitmentLinks = [
    {
      to: buildSemanticUrl(ROUTES.RECRUITMENT.DASHBOARD),
      rawPath: ROUTES.RECRUITMENT.DASHBOARD,
      label: "Dashboard",
      title: "Dashboard",
      keywords: ["recruitment"],
      icon: <LayoutDashboard size={15} />,
      activePaths: [ROUTES.RECRUITMENT.DASHBOARD, "/recruitment/dashboard"]
    },
    {
      to: buildSemanticUrl(ROUTES.RECRUITMENT.JOBS),
      rawPath: ROUTES.RECRUITMENT.JOBS,
      label: "Job Listings",
      title: "Job Listings",
      icon: <Briefcase size={15} />,
      activePaths: [ROUTES.RECRUITMENT.JOBS, ROUTES.RECRUITMENT.CREATE_JOB, "/recruitment/jobs", "/recruitment/add-job", "/recruitment/create-job"]
    },
    {
      to: buildSemanticUrl(ROUTES.RECRUITMENT.APPLICATIONS),
      rawPath: ROUTES.RECRUITMENT.APPLICATIONS,
      label: "Job Applications",
      title: "Job Applications",
      icon: <Users size={15} />,
      activePaths: [ROUTES.RECRUITMENT.APPLICATIONS, "/recruitment/job-applications", "/recruitment/pipeline"]
    },
    {
      to: buildSemanticUrl(ROUTES.RECRUITMENT.INTERVIEWS),
      rawPath: ROUTES.RECRUITMENT.INTERVIEWS,
      label: "Interview Schedule",
      title: "Interview Schedule",
      icon: <Calendar size={15} />,
      activePaths: [ROUTES.RECRUITMENT.INTERVIEWS, "/recruitment/interview-schedule", "/recruitment/schedule-interview"]
    },
    {
      to: buildSemanticUrl(ROUTES.RECRUITMENT.CANDIDATES),
      rawPath: ROUTES.RECRUITMENT.CANDIDATES,
      label: "Candidate Database",
      title: "Candidate Database",
      icon: <UserCog size={15} />,
      activePaths: [ROUTES.RECRUITMENT.CANDIDATES, "/recruitment/candidate-database", "/recruitment/add-candidate"]
    },
  ];

  const collapsibleSections = [
    {
      key: "crm",
      title: "CRM",
      icon: <Handshake size={16} />,
      badge: crmBadgeCount,
      visible: hasPermission('leads', 'read') || hasPermission('clients', 'read') || hasPermission('deals', 'read') || hasPermission('pipeline', 'read'),
      items: [
        {
          to: buildSemanticUrl(ROUTES.CRM.LEADS),
          label: "Leads",
          title: "Leads",
          icon: <UserCog size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.CRM.LEADS, ["/leads"])),
          visible: hasPermission('leads', 'read') || hasPermission('leads', 'create'),
        },
        {
          to: buildSemanticUrl(ROUTES.CRM.CLIENTS),
          label: "Clients",
          title: "Contacts / Clients",
          keywords: ["contacts"],
          icon: <Handshake size={18} />,
          badge: unreadClientNotificationsCount,
          isActive: Boolean(isRouteActive(ROUTES.CRM.CLIENTS, ["/clients"])),
          visible: hasPermission('clients', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.CRM.DEALS),
          label: "Deals",
          title: "Deals",
          icon: <TrendingUp size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.CRM.DEALS, ["/deals"])),
          visible: hasPermission('deals', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.CRM.PIPELINE),
          label: "Pipeline",
          title: "Pipeline",
          icon: <GitBranch size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.CRM.PIPELINE, ["/pipeline"])),
          visible: hasPermission('pipeline', 'read'),
        },
      ],
    },
    {
      key: "hr",
      title: "HR",
      icon: <Users size={16} />,
      badge: hrBadgeCount,
      visible: hasPermission('employees', 'read') || hasPermission('attendance', 'read') || hasPermission('leaves', 'read') || hasPermission('biometric-logs', 'read'),
      items: [
        {
          to: buildSemanticUrl(ROUTES.WORKFORCE.EMPLOYEES),
          label: "Employees",
          title: "Employees",
          icon: <Users size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.WORKFORCE.EMPLOYEES, ["/employees"])),
          visible: hasPermission('employees', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.WORKFORCE.ATTENDANCE),
          label: "Attendance",
          title: "Attendance",
          icon: <Clock size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.WORKFORCE.ATTENDANCE, ["/attendance"])),
          visible: hasPermission('attendance', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.WORKFORCE.LEAVES),
          label: "Leaves",
          title: "Leaves",
          icon: <Umbrella size={18} />,
          badge: unreadLeaveNotificationsCount,
          isActive: Boolean(isRouteActive(ROUTES.WORKFORCE.LEAVES, ["/leaves"])),
          visible: hasPermission('leaves', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.WORKFORCE.BIOMETRIC_LOGS),
          label: "Biometric Logs",
          title: "Biometric Logs",
          icon: <Fingerprint size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.WORKFORCE.BIOMETRIC_LOGS, ["/biometric-attendance"])),
          visible: hasPermission("biometric-logs", "read"),
        },
      ],
    },
    {
      key: "recruitment",
      title: "RECRUITMENT",
      icon: <Building2 size={16} />,
      badge: 0,
      visible: hasPermission('recruitment', 'read'),
      items: recruitmentLinks.map((link) => ({
        ...link,
        isActive: link.activePaths.some(p => location.pathname === p || location.pathname.startsWith(p)),
        visible: true,
      })),
    },
    {
      key: "projects",
      title: "PROJECTS",
      icon: <Package size={16} />,
      badge: projectsBadgeCount,
      visible: hasPermission('projects', 'read') || hasPermission('assignments', 'read') || hasPermission('goals', 'read'),
      items: [
        {
          to: buildSemanticUrl(ROUTES.PROJECTS.OVERVIEW),
          label: "Projects",
          title: "Projects",
          icon: <Package size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.PROJECTS.OVERVIEW, ["/projects"])),
          visible: hasPermission('projects', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.ASSIGNMENTS.OVERVIEW),
          label: "Assignments",
          title: "Assignments",
          icon: <Briefcase size={18} />,
          badge: unreadAssignmentNotificationsCount,
          isActive: Boolean(isRouteActive(ROUTES.ASSIGNMENTS.OVERVIEW, ["/assignments"])),
          visible: hasPermission('assignments', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.TASKS.GOALS),
          label: "Tasks",
          title: "Tasks",
          keywords: ["goals"],
          icon: <Target size={18} />,
          badge: unreadTaskNotificationsCount,
          isActive: Boolean(isRouteActive(ROUTES.TASKS.GOALS, ["/goals"])),
          visible: hasPermission('goals', 'read'),
        },
      ],
    },
    {
      key: "finance",
      title: "FINANCE",
      icon: <Wallet size={16} />,
      badge: 0,
      visible: hasPermission('accounts', 'read') || hasPermission('payroll', 'read') || hasPermission('my-payslips', 'read'),
      items: [
        {
          to: buildSemanticUrl(ROUTES.FINANCE.PAYMENTS),
          label: "Accounts",
          title: "Accounts",
          keywords: ["payments", "client payments"],
          icon: <Wallet size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.FINANCE.PAYMENTS, ["/client-payments"])),
          visible: hasPermission('accounts', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.FINANCE.PAYROLL),
          label: "Payroll",
          title: "Payroll",
          icon: <Wallet size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.FINANCE.PAYROLL, ["/payroll"])),
          visible: hasPermission("payroll", "read"),
        },
        {
          to: buildSemanticUrl(ROUTES.FINANCE.MY_PAYSLIPS),
          label: "Salary Slip",
          title: "Salary Slip",
          keywords: ["payslips", "payroll"],
          icon: <Landmark size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.FINANCE.MY_PAYSLIPS, ["/finance", "/my-payroll"])),
          visible: hasPermission("my-payslips", "read"),
        },
      ],
    },
    {
      key: "resources",
      title: "RESOURCES",
      icon: <Store size={16} />,
      badge: 0,
      visible: hasPermission('vendor-management', 'read') || hasPermission('assets', 'read'),
      items: [
        {
          to: buildSemanticUrl(ROUTES.OPERATIONS.VENDOR_MANAGEMENT),
          label: "Vendors",
          title: "Vendors",
          icon: <Store size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.OPERATIONS.VENDOR_MANAGEMENT, ["/vendor-management", "/vendors", "/operations/vendor-management"])),
          visible: hasPermission('vendor-management', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.OPERATIONS.ASSETS),
          label: "Assets",
          title: "Assets",
          icon: <Package size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.OPERATIONS.ASSETS, ["/assets"])),
          visible: hasPermission('assets', 'read'),
        },
      ],
    },
    {
      key: "documents",
      title: "DOCUMENTS",
      icon: <FolderOpen size={16} />,
      badge: 0,
      visible: hasPermission('documents', 'read') || hasPermission('my-documents', 'read') || hasPermission('proposals', 'read') || hasPermission('letters', 'read'),
      items: [
        {
          to: buildSemanticUrl(
            ROUTES.DOCUMENTS.REPOSITORY,
            hasPermission('documents', 'read') ? {} : { tab: 'my' }
          ),
          label: "Documents",
          title: "Documents",
          keywords: ["my documents", "client documents"],
          icon: <FolderOpen size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.DOCUMENTS.REPOSITORY, ["/documents", "/my-documents", "/documents/personal"])),
          visible: hasPermission('documents', 'read') || hasPermission('my-documents', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.DOCUMENTS.PROPOSALS),
          label: "Proposals",
          title: "Proposals",
          icon: <FileText size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.DOCUMENTS.PROPOSALS, ["/proposals"])),
          visible: hasPermission('proposals', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.DOCUMENTS.LETTERS),
          label: "Letters",
          title: "Letters",
          icon: <Mail size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.DOCUMENTS.LETTERS, ["/letters"])),
          visible: hasPermission('letters', 'read'),
        },
      ],
    },
    {
      key: "communications",
      title: "COMMUNICATIONS",
      icon: <Megaphone size={16} />,
      badge: communicationsBadgeCount,
      visible: true,
      items: [
        {
          to: buildSemanticUrl(ROUTES.OPERATIONS.BROADCASTS),
          label: "Announcements",
          title: "Announcements",
          keywords: ["broadcasts"],
          icon: <Megaphone size={18} />,
          badge: unreadAnnouncementNotificationsCount,
          isActive: Boolean(isRouteActive(ROUTES.OPERATIONS.BROADCASTS, ["/broadcasts"])),
          visible: hasPermission('broadcasts', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.OPERATIONS.MEETINGS),
          label: "Meetings",
          title: "Meetings",
          keywords: ["nexmeet"],
          icon: <Video size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.OPERATIONS.MEETINGS, ["/meetings"])),
          visible: hasPermission('meetings', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.SYSTEM.NOTIFICATIONS),
          label: "Notifications",
          title: "Notifications",
          icon: <Bell size={18} />,
          badge: unreadNotificationsCount,
          isActive: Boolean(isRouteActive(ROUTES.SYSTEM.NOTIFICATIONS, ["/notifications"])),
          visible: true,
        },
        {
          to: buildSemanticUrl(ROUTES.AI.CHATS),
          label: "AI Chats",
          title: "AI Chats",
          icon: <Bot size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.AI.CHATS, ["/ai-chats"])),
          visible: hasPermission('ai-chats', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.OPERATIONS.ACTIVITIES),
          label: "Activities",
          title: "Activities",
          icon: <Activity size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.OPERATIONS.ACTIVITIES, ["/activities"])),
          visible: hasPermission('activities', 'read'),
        },
      ],
    },
    {
      key: "administration",
      title: "ADMINISTRATION",
      icon: <Shield size={16} />,
      badge: 0,
      visible: hasPermission('roles', 'read') || isAdmin,
      items: [
        {
          to: buildSemanticUrl(ROUTES.WORKFORCE.ROLES),
          label: "User & Roles",
          title: "User & Roles",
          keywords: ["roles"],
          icon: <Shield size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.WORKFORCE.ROLES, ["/roles"])),
          visible: hasPermission('roles', 'read'),
        },
        {
          to: buildSemanticUrl(ROUTES.SYSTEM.BRANCHES),
          label: "Branch",
          title: "Branch",
          keywords: ["branches"],
          icon: <Building2 size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.SYSTEM.BRANCHES, ["/branches"])),
          visible: isAdmin,
        },
        {
          to: buildSemanticUrl(ROUTES.SYSTEM.SETTINGS),
          label: "Settings",
          title: "Settings",
          icon: <Settings size={18} />,
          isActive: Boolean(isRouteActive(ROUTES.SYSTEM.SETTINGS, ["/settings"])),
          visible: isAdmin,
        },
      ],
    },
  ];

  const visibleOverviewItems = filterSectionItems(overviewItems, "OVERVIEW");
  const visibleCollapsibleSections = collapsibleSections
    .filter((section) => section.visible)
    .map((section) => ({
      ...section,
      filteredItems: filterSectionItems(section.items, section.title),
    }))
    .filter((section) => !activeSearch || section.filteredItems.length > 0);

  const profileNavItem = {
    to: buildSemanticUrl(ROUTES.SYSTEM.PROFILE),
    label: "Profile",
    title: "Profile",
    icon: <User size={20} />,
    isActive: Boolean(isRouteActive(ROUTES.SYSTEM.PROFILE, ["/profile"])),
    visible: !isAdmin,
  };
  const showProfileNavItem = profileNavItem.visible && matchesSearchItem(profileNavItem);

  const allMatchedLinks = [
    ...visibleOverviewItems,
    ...visibleCollapsibleSections.flatMap((section) => section.filteredItems),
    ...(showProfileNavItem ? [profileNavItem] : []),
  ];

  const handleSidebarSearchKeyDown = (e) => {
    if (e.key === "Escape") {
      setSidebarSearch("");
      return;
    }
    if (e.key === "Enter" && activeSearch && allMatchedLinks.length > 0) {
      e.preventDefault();
      navigate(allMatchedLinks[0].to);
      setIsOpen(false);
    }
  };

  const renderNavLink = (item, extraStyle) => (
    <Link
      key={`${item.to}-${item.label}`}
      to={item.to}
      onClick={handleLinkClick}
      className={`nav-item ${item.isActive ? "nav-item-active" : ""}`}
      title={item.title || item.label}
      style={extraStyle}
    >
      {item.icon}
      {item.badge > 0 && <span className="nav-badge">{item.badge}</span>}
      <span className="nav-label">{item.label}</span>
    </Link>
  );

  return (
    <>
      {/* Mobile Header */}
      <div className="mobile-header">
        <h2>HRMS</h2>
        <button className="hamburger" onClick={() => setIsOpen(!isOpen)}>
          {isOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>

      <div
        className={`mobile-overlay ${isOpen ? "open" : ""}`}
        onClick={() => setIsOpen(false)}
      />

      <nav className={`navbar ${sidebarExpanded ? "expanded" : ""} ${isOpen ? "open" : ""}`}>
        <div className="navbar-container">

          {/* Logo + desktop toggle */}
          <div className="navbar-brand">
            <Link to={buildSemanticUrl(ROUTES.DASHBOARD.OVERVIEW)} onClick={handleLinkClick} className="brand-link">
              <div
                className="brand-text-icon"
                onClick={(e) => { e.preventDefault(); if (!sidebarExpanded) setSidebarExpanded(true); }}
                title={!sidebarExpanded ? "Expand sidebar" : undefined}
                style={!sidebarExpanded ? { cursor: 'pointer' } : {}}
              >
                <img src="/BICON.png" alt="Bhoomi" className="brand-logo-image" />
              </div>
              <span className="brand-text-full">
                <div className="brand-header-row">
                  <span className="brand-text-main">Bhoomi</span>
                  <span className="brand-erp-badge">ERP</span>
                </div>
                <span className="brand-text-sub">HRMS & Operations Suite</span>
              </span>
            </Link>
            <button
              type="button"
              className="sidebar-toggle"
              onClick={() => setSidebarExpanded((e) => !e)}
              title={sidebarExpanded ? "Collapse sidebar" : "Expand sidebar"}
            >
              {sidebarExpanded ? <ChevronsLeft size={16} /> : <ChevronsRight size={16} />}
            </button>
          </div>

          {/* Nav Items */}
          <div className="navbar-menu">

            {/* OVERVIEW SECTION - NOT COLLAPSIBLE */}
            <div className="nav-section nav-section-static">
              {showSectionHeaders && (
                <div className="nav-section-header nav-section-header-static">
                  <div className="nav-section-header-left">
                    <span className="nav-section-label-text nav-section-label-visible">OVERVIEW</span>
                  </div>
                  <div className="navbar-overview-search">
                    <Search size={12} className="navbar-overview-search-icon" />
                    <input
                      type="text"
                      className="navbar-overview-search-input"
                      placeholder="Search..."
                      aria-label="Search navigation"
                      value={sidebarSearch}
                      onChange={(e) => setSidebarSearch(e.target.value)}
                      onKeyDown={handleSidebarSearchKeyDown}
                    />
                    {sidebarSearch && (
                      <button
                        type="button"
                        className="navbar-overview-search-clear"
                        onClick={() => setSidebarSearch("")}
                        title="Clear search"
                        aria-label="Clear search"
                      >
                        <X size={10} />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {visibleOverviewItems.length > 0 && (
                <div className="nav-section-items">
                  {visibleOverviewItems.map((item) => renderNavLink(item))}
                </div>
              )}
            </div>

            {visibleCollapsibleSections.map((section) => {
              const isSectionOpen = !showSectionHeaders || Boolean(activeSearch) || openSections[section.key];
              return (
                <div className="nav-section" key={section.key}>
                  {showSectionHeaders && (
                    <button
                      type="button"
                      className="nav-section-header"
                      onClick={() => toggleSection(section.key)}
                    >
                      <div className="nav-section-header-left">
                        {section.icon}
                        <span className="nav-section-label-text">{section.title}</span>
                      </div>
                      {section.badge > 0 && <span className="nav-section-badge">{section.badge}</span>}
                      <ChevronRight
                        size={14}
                        className={`nav-section-arrow ${isSectionOpen ? 'open' : ''}`}
                      />
                    </button>
                  )}

                  {isSectionOpen && (
                    <div className="nav-section-items">
                      {section.filteredItems.map((item) => renderNavLink(item))}
                    </div>
                  )}
                </div>
              );
            })}

            {showProfileNavItem && renderNavLink(profileNavItem, { marginTop: '10px' })}

            {activeSearch && allMatchedLinks.length === 0 && (
              <div className="navbar-search-empty">No matching menu</div>
            )}
          </div>

          {/* User / Logout */}
          <div className="navbar-user">
            {!isAdmin && (
              <Link
                to={buildSemanticUrl(ROUTES.SYSTEM.PROFILE)}
                onClick={handleLinkClick}
                className="nav-item nav-user-avatar"
                title={[
                  `${user?.firstName || ""} ${user?.lastName || ""}`.trim(),
                  user?.employeeId,
                  user?.role?.name,
                ].filter(Boolean).join(" • ")}
              >
                <UserAvatar user={user} size={34} bg="#166534" fallback={<User size={18} />} />
                <span className="nav-label nav-user-meta">
                  <span className="nav-user-name">{user?.firstName} {user?.lastName}</span>
                  {(user?.employeeId || user?.role?.name) && (
                    <span className="nav-user-sub">
                      {[user?.employeeId, user?.role?.name].filter(Boolean).join(" • ")}
                    </span>
                  )}
                </span>
              </Link>
            )}
            {isAdmin && <div className="nav-role-badge">{user?.role?.name}</div>}
            <button onClick={() => { logout(); setIsOpen(false); }} className="nav-item nav-logout" title="Logout">
              <LogOut size={20} />
              <span className="nav-label">Logout</span>
            </button>
          </div>

        </div>
      </nav>
    </>
  );
}

export default Navbar;
