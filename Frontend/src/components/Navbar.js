import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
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
  ChevronsLeft, ChevronsRight, Store, Bot, ChevronRight, ChevronDown, Video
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
  const [isOpen, setIsOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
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

  const recruitmentLinks = [
    {
      to: buildSemanticUrl(ROUTES.RECRUITMENT.DASHBOARD),
      rawPath: ROUTES.RECRUITMENT.DASHBOARD,
      label: "Dashboard",
      icon: <LayoutDashboard size={15} />,
      activePaths: [ROUTES.RECRUITMENT.DASHBOARD, "/recruitment/dashboard"]
    },
    {
      to: buildSemanticUrl(ROUTES.RECRUITMENT.JOBS),
      rawPath: ROUTES.RECRUITMENT.JOBS,
      label: "Job Listings",
      icon: <Briefcase size={15} />,
      activePaths: [ROUTES.RECRUITMENT.JOBS, ROUTES.RECRUITMENT.CREATE_JOB, "/recruitment/jobs", "/recruitment/add-job", "/recruitment/create-job"]
    },
    {
      to: buildSemanticUrl(ROUTES.RECRUITMENT.APPLICATIONS),
      rawPath: ROUTES.RECRUITMENT.APPLICATIONS,
      label: "Job Applications",
      icon: <Users size={15} />,
      activePaths: [ROUTES.RECRUITMENT.APPLICATIONS, "/recruitment/job-applications", "/recruitment/pipeline"]
    },
    {
      to: buildSemanticUrl(ROUTES.RECRUITMENT.INTERVIEWS),
      rawPath: ROUTES.RECRUITMENT.INTERVIEWS,
      label: "Interview Schedule",
      icon: <Calendar size={15} />,
      activePaths: [ROUTES.RECRUITMENT.INTERVIEWS, "/recruitment/interview-schedule", "/recruitment/schedule-interview"]
    },
    {
      to: buildSemanticUrl(ROUTES.RECRUITMENT.CANDIDATES),
      rawPath: ROUTES.RECRUITMENT.CANDIDATES,
      label: "Candidate Database",
      icon: <UserCog size={15} />,
      activePaths: [ROUTES.RECRUITMENT.CANDIDATES, "/recruitment/candidate-database", "/recruitment/add-candidate"]
    },
  ];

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
                </div>
              )}

              <div className="nav-section-items">
                <Link
                  to={buildSemanticUrl(ROUTES.DASHBOARD.OVERVIEW)}
                  onClick={handleLinkClick}
                  className={`nav-item ${isRouteActive(ROUTES.DASHBOARD.OVERVIEW, ["/"])}`}
                  title="Dashboard"
                >
                  <LayoutDashboard size={18} /><span className="nav-label">Dashboard</span>
                </Link>

                {hasPermission('calendar', 'read') && (
                  <Link
                    to={buildSemanticUrl(ROUTES.OPERATIONS.CALENDAR)}
                    onClick={handleLinkClick}
                    className={`nav-item ${isRouteActive(ROUTES.OPERATIONS.CALENDAR, ["/calendar"])}`}
                    title="Calendar"
                  >
                    <Calendar size={18} /><span className="nav-label">Calendar</span>
                  </Link>
                )}
              </div>
            </div>

            {/* CRM SECTION */}
            {(hasPermission('leads', 'read') || hasPermission('clients', 'read') || hasPermission('deals', 'read') || hasPermission('pipeline', 'read')) && (
              <div className="nav-section">
                {showSectionHeaders && (
                  <button
                    type="button"
                    className="nav-section-header"
                    onClick={() => toggleSection('crm')}
                  >
                    <div className="nav-section-header-left">
                      <Handshake size={16} />
                      <span className="nav-section-label-text">CRM</span>
                    </div>
                    {crmBadgeCount > 0 && <span className="nav-section-badge">{crmBadgeCount}</span>}
                    <ChevronRight
                      size={14}
                      className={`nav-section-arrow ${openSections.crm ? 'open' : ''}`}
                    />
                  </button>
                )}

                {(!showSectionHeaders || openSections.crm) && (
                  <div className="nav-section-items">
                    {(hasPermission('leads', 'read') || hasPermission('leads', 'create')) && (
                      <Link
                        to={buildSemanticUrl(ROUTES.CRM.LEADS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.CRM.LEADS, ["/leads"])}`}
                        title="Leads"
                      >
                        <UserCog size={18} /><span className="nav-label">Leads</span>
                      </Link>
                    )}

                    {hasPermission('clients', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.CRM.CLIENTS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.CRM.CLIENTS, ["/clients"])}`}
                        title="Contacts / Clients"
                      >
                        <Handshake size={18} />
                        {unreadClientNotificationsCount > 0 && <span className="nav-badge">{unreadClientNotificationsCount}</span>}
                        <span className="nav-label">Clients</span>
                      </Link>
                    )}

                    {hasPermission('deals', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.CRM.DEALS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.CRM.DEALS, ["/deals"])}`}
                        title="Deals"
                      >
                        <TrendingUp size={18} /><span className="nav-label">Deals</span>
                      </Link>
                    )}

                    {hasPermission('pipeline', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.CRM.PIPELINE)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.CRM.PIPELINE, ["/pipeline"])}`}
                        title="Pipeline"
                      >
                        <GitBranch size={18} /><span className="nav-label">Pipeline</span>
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* HR SECTION */}
            {(hasPermission('employees', 'read') || hasPermission('attendance', 'read') || hasPermission('leaves', 'read') || hasPermission('biometric-logs', 'read')) && (
              <div className="nav-section">
                {showSectionHeaders && (
                  <button
                    type="button"
                    className="nav-section-header"
                    onClick={() => toggleSection('hr')}
                  >
                    <div className="nav-section-header-left">
                      <Users size={16} />
                      <span className="nav-section-label-text">HR</span>
                    </div>
                    {hrBadgeCount > 0 && <span className="nav-section-badge">{hrBadgeCount}</span>}
                    <ChevronRight
                      size={14}
                      className={`nav-section-arrow ${openSections.hr ? 'open' : ''}`}
                    />
                  </button>
                )}

                {(!showSectionHeaders || openSections.hr) && (
                  <div className="nav-section-items">
                    {hasPermission('employees', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.WORKFORCE.EMPLOYEES)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.WORKFORCE.EMPLOYEES, ["/employees"])}`}
                        title="Employees"
                      >
                        <Users size={18} /><span className="nav-label">Employees</span>
                      </Link>
                    )}

                    {hasPermission('attendance', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.WORKFORCE.ATTENDANCE)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.WORKFORCE.ATTENDANCE, ["/attendance"])}`}
                        title="Attendance"
                      >
                        <Clock size={18} /><span className="nav-label">Attendance</span>
                      </Link>
                    )}

                    {hasPermission('leaves', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.WORKFORCE.LEAVES)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.WORKFORCE.LEAVES, ["/leaves"])}`}
                        title="Leaves"
                      >
                        <Umbrella size={18} />
                        {unreadLeaveNotificationsCount > 0 && <span className="nav-badge">{unreadLeaveNotificationsCount}</span>}
                        <span className="nav-label">Leaves</span>
                      </Link>
                    )}

                    {hasPermission("biometric-logs", "read") && (
                      <Link
                        to={buildSemanticUrl(ROUTES.WORKFORCE.BIOMETRIC_LOGS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.WORKFORCE.BIOMETRIC_LOGS, ["/biometric-attendance"])}`}
                        title="Biometric Logs"
                      >
                        <Fingerprint size={18} /><span className="nav-label">Biometric Logs</span>
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* RECRUITMENT SECTION */}
            {hasPermission('recruitment', 'read') && (
              <div className="nav-section">
                {showSectionHeaders && (
                  <button
                    type="button"
                    className="nav-section-header"
                    onClick={() => toggleSection('recruitment')}
                  >
                    <div className="nav-section-header-left">
                      <Building2 size={16} />
                      <span className="nav-section-label-text">RECRUITMENT</span>
                    </div>
                    <ChevronRight
                      size={14}
                      className={`nav-section-arrow ${openSections.recruitment ? 'open' : ''}`}
                    />
                  </button>
                )}

                {(!showSectionHeaders || openSections.recruitment) && (
                  <div className="nav-section-items">
                    {recruitmentLinks.map((link) => (
                      <Link
                        key={link.to}
                        to={link.to}
                        onClick={handleLinkClick}
                        className={`nav-item ${link.activePaths.some(p => location.pathname === p || location.pathname.startsWith(p)) ? "nav-item-active" : ""}`}
                        title={link.label}
                      >
                        {link.icon}
                        <span className="nav-label">{link.label}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* PROJECTS SECTION */}
            {(hasPermission('projects', 'read') || hasPermission('assignments', 'read') || hasPermission('goals', 'read')) && (
              <div className="nav-section">
                {showSectionHeaders && (
                  <button
                    type="button"
                    className="nav-section-header"
                    onClick={() => toggleSection('projects')}
                  >
                    <div className="nav-section-header-left">
                      <Package size={16} />
                      <span className="nav-section-label-text">PROJECTS</span>
                    </div>
                    {projectsBadgeCount > 0 && <span className="nav-section-badge">{projectsBadgeCount}</span>}
                    <ChevronRight
                      size={14}
                      className={`nav-section-arrow ${openSections.projects ? 'open' : ''}`}
                    />
                  </button>
                )}

                {(!showSectionHeaders || openSections.projects) && (
                  <div className="nav-section-items">
                    {hasPermission('projects', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.PROJECTS.OVERVIEW)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.PROJECTS.OVERVIEW, ["/projects"])}`}
                        title="Projects"
                      >
                        <Package size={18} /><span className="nav-label">Projects</span>
                      </Link>
                    )}

                    {hasPermission('assignments', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.ASSIGNMENTS.OVERVIEW)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.ASSIGNMENTS.OVERVIEW, ["/assignments"])}`}
                        title="Assignments"
                      >
                        <Briefcase size={18} />
                        {unreadAssignmentNotificationsCount > 0 && <span className="nav-badge">{unreadAssignmentNotificationsCount}</span>}
                        <span className="nav-label">Assignments</span>
                      </Link>
                    )}

                    {hasPermission('goals', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.TASKS.GOALS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.TASKS.GOALS, ["/goals"])}`}
                        title="Tasks"
                      >
                        <Target size={18} />
                        {unreadTaskNotificationsCount > 0 && <span className="nav-badge">{unreadTaskNotificationsCount}</span>}
                        <span className="nav-label">Tasks</span>
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* FINANCE SECTION */}
            {(hasPermission('accounts', 'read') || hasPermission('payroll', 'read') || hasPermission('my-payslips', 'read')) && (
              <div className="nav-section">
                {showSectionHeaders && (
                  <button
                    type="button"
                    className="nav-section-header"
                    onClick={() => toggleSection('finance')}
                  >
                    <div className="nav-section-header-left">
                      <Wallet size={16} />
                      <span className="nav-section-label-text">FINANCE</span>
                    </div>
                    <ChevronRight
                      size={14}
                      className={`nav-section-arrow ${openSections.finance ? 'open' : ''}`}
                    />
                  </button>
                )}

                {(!showSectionHeaders || openSections.finance) && (
                  <div className="nav-section-items">
                    {hasPermission('accounts', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.FINANCE.PAYMENTS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.FINANCE.PAYMENTS, ["/client-payments"])}`}
                        title="Accounts"
                      >
                        <Wallet size={18} /><span className="nav-label">Accounts</span>
                      </Link>
                    )}

                    {hasPermission("payroll", "read") && (
                      <Link
                        to={buildSemanticUrl(ROUTES.FINANCE.PAYROLL)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.FINANCE.PAYROLL, ["/payroll"])}`}
                        title="Payroll"
                      >
                        <Wallet size={18} /><span className="nav-label">Payroll</span>
                      </Link>
                    )}

                    {hasPermission("my-payslips", "read") && (
                      <Link
                        to={buildSemanticUrl(ROUTES.FINANCE.MY_PAYSLIPS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.FINANCE.MY_PAYSLIPS, ["/finance", "/my-payroll"])}`}
                        title="Salary Slip"
                      >
                        <Landmark size={18} /><span className="nav-label">Salary Slip</span>
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* RESOURCES SECTION */}
            {(hasPermission('vendor-management', 'read') || hasPermission('assets', 'read')) && (
              <div className="nav-section">
                {showSectionHeaders && (
                  <button
                    type="button"
                    className="nav-section-header"
                    onClick={() => toggleSection('resources')}
                  >
                    <div className="nav-section-header-left">
                      <Store size={16} />
                      <span className="nav-section-label-text">RESOURCES</span>
                    </div>
                    <ChevronRight
                      size={14}
                      className={`nav-section-arrow ${openSections.resources ? 'open' : ''}`}
                    />
                  </button>
                )}

                {(!showSectionHeaders || openSections.resources) && (
                  <div className="nav-section-items">
                    {hasPermission('vendor-management', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.OPERATIONS.VENDOR_MANAGEMENT)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.OPERATIONS.VENDOR_MANAGEMENT, ["/vendor-management", "/vendors", "/operations/vendor-management"])}`}
                        title="Vendors"
                      >
                        <Store size={18} /><span className="nav-label">Vendors</span>
                      </Link>
                    )}

                    {hasPermission('assets', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.OPERATIONS.ASSETS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.OPERATIONS.ASSETS, ["/assets"])}`}
                        title="Assets"
                      >
                        <Package size={18} /><span className="nav-label">Assets</span>
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* DOCUMENTS SECTION */}
            {(hasPermission('documents', 'read') || hasPermission('my-documents', 'read') || hasPermission('proposals', 'read') || hasPermission('letters', 'read')) && (
              <div className="nav-section">
                {showSectionHeaders && (
                  <button
                    type="button"
                    className="nav-section-header"
                    onClick={() => toggleSection('documents')}
                  >
                    <div className="nav-section-header-left">
                      <FolderOpen size={16} />
                      <span className="nav-section-label-text">DOCUMENTS</span>
                    </div>
                    <ChevronRight
                      size={14}
                      className={`nav-section-arrow ${openSections.documents ? 'open' : ''}`}
                    />
                  </button>
                )}

                {(!showSectionHeaders || openSections.documents) && (
                  <div className="nav-section-items">
                    {hasPermission('documents', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.DOCUMENTS.REPOSITORY)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.DOCUMENTS.REPOSITORY, ["/documents"])}`}
                        title="Documents"
                      >
                        <FolderOpen size={18} /><span className="nav-label">Documents</span>
                      </Link>
                    )}

                    {hasPermission('my-documents', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.DOCUMENTS.PERSONAL)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.DOCUMENTS.PERSONAL, ["/my-documents"])}`}
                        title="My Documents"
                      >
                        <FileText size={18} /><span className="nav-label">My Documents</span>
                      </Link>
                    )}

                    {hasPermission('proposals', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.DOCUMENTS.PROPOSALS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.DOCUMENTS.PROPOSALS, ["/proposals"])}`}
                        title="Proposals"
                      >
                        <FileText size={18} /><span className="nav-label">Proposals</span>
                      </Link>
                    )}

                    {hasPermission('letters', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.DOCUMENTS.LETTERS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.DOCUMENTS.LETTERS, ["/letters"])}`}
                        title="Letters"
                      >
                        <Mail size={18} /><span className="nav-label">Letters</span>
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* COMMUNICATIONS SECTION */}
            <div className="nav-section">
                {showSectionHeaders && (
                  <button
                    type="button"
                    className="nav-section-header"
                    onClick={() => toggleSection('communications')}
                  >
                    <div className="nav-section-header-left">
                      <Megaphone size={16} />
                      <span className="nav-section-label-text">COMMUNICATIONS</span>
                    </div>
                    {communicationsBadgeCount > 0 && <span className="nav-section-badge">{communicationsBadgeCount}</span>}
                    <ChevronRight
                      size={14}
                      className={`nav-section-arrow ${openSections.communications ? 'open' : ''}`}
                    />
                  </button>
                )}

                {(!showSectionHeaders || openSections.communications) && (
                  <div className="nav-section-items">
                    {hasPermission('broadcasts', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.OPERATIONS.BROADCASTS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.OPERATIONS.BROADCASTS, ["/broadcasts"])}`}
                        title="Announcements"
                      >
                        <Megaphone size={18} />
                        {unreadAnnouncementNotificationsCount > 0 && <span className="nav-badge">{unreadAnnouncementNotificationsCount}</span>}
                        <span className="nav-label">Announcements</span>
                      </Link>
                    )}

                    {hasPermission('meetings', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.OPERATIONS.MEETINGS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.OPERATIONS.MEETINGS, ["/meetings"])}`}
                        title="Meetings"
                      >
                        <Video size={18} />
                        <span className="nav-label">Meetings</span>
                      </Link>
                    )}

                    <Link
                      to={buildSemanticUrl(ROUTES.SYSTEM.NOTIFICATIONS)}
                      onClick={handleLinkClick}
                      className={`nav-item ${isRouteActive(ROUTES.SYSTEM.NOTIFICATIONS, ["/notifications"])}`}
                      title="Notifications"
                    >
                      <Bell size={18} />
                      {unreadNotificationsCount > 0 && <span className="nav-badge">{unreadNotificationsCount}</span>}
                      <span className="nav-label">Notifications</span>
                    </Link>

                    {hasPermission('ai-chats', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.AI.CHATS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.AI.CHATS, ["/ai-chats"])}`}
                        title="AI Chats"
                      >
                        <Bot size={18} /><span className="nav-label">AI Chats</span>
                      </Link>
                    )}

                    {hasPermission('activities', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.OPERATIONS.ACTIVITIES)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.OPERATIONS.ACTIVITIES, ["/activities"])}`}
                        title="Activities"
                      >
                        <Activity size={18} /><span className="nav-label">Activities</span>
                      </Link>
                    )}
                  </div>
                )}
            </div>

            {/* ADMINISTRATION SECTION */}
            {(hasPermission('roles', 'read') || isAdmin) && (
              <div className="nav-section">
                {showSectionHeaders && (
                  <button
                    type="button"
                    className="nav-section-header"
                    onClick={() => toggleSection('administration')}
                  >
                    <div className="nav-section-header-left">
                      <Shield size={16} />
                      <span className="nav-section-label-text">ADMINISTRATION</span>
                    </div>
                    <ChevronRight
                      size={14}
                      className={`nav-section-arrow ${openSections.administration ? 'open' : ''}`}
                    />
                  </button>
                )}

                {(!showSectionHeaders || openSections.administration) && (
                  <div className="nav-section-items">
                    {hasPermission('roles', 'read') && (
                      <Link
                        to={buildSemanticUrl(ROUTES.WORKFORCE.ROLES)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.WORKFORCE.ROLES, ["/roles"])}`}
                        title="User & Roles"
                      >
                        <Shield size={18} /><span className="nav-label">User & Roles</span>
                      </Link>
                    )}

                    {isAdmin && (
                      <Link
                        to={buildSemanticUrl(ROUTES.SYSTEM.BRANCHES)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.SYSTEM.BRANCHES, ["/branches"])}`}
                        title="Branch"
                      >
                        <Building2 size={18} /><span className="nav-label">Branch</span>
                      </Link>
                    )}

                    {isAdmin && (
                      <Link
                        to={buildSemanticUrl(ROUTES.SYSTEM.SETTINGS)}
                        onClick={handleLinkClick}
                        className={`nav-item ${isRouteActive(ROUTES.SYSTEM.SETTINGS, ["/settings"])}`}
                        title="Settings"
                      >
                        <Settings size={18} /><span className="nav-label">Settings</span>
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}

            {!isAdmin && (
              <Link
                to={buildSemanticUrl(ROUTES.SYSTEM.PROFILE)}
                onClick={handleLinkClick}
                className={`nav-item ${isRouteActive(ROUTES.SYSTEM.PROFILE, ["/profile"])}`}
                title="Profile"
                style={{ marginTop: '10px' }}
              >
                <User size={20} />
                <span className="nav-label">Profile</span>
              </Link>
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
