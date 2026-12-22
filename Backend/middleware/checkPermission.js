const checkPermission = (moduleOrModules, actionOrActions) => {
  return (req, res, next) => {
    try {
      const userRole = req.user?.role;

      if (!userRole) {
        return res.status(403).json({ message: 'Access denied: No role assigned' });
      }

      const roleName = (typeof userRole === 'object' && userRole !== null ? userRole.name : userRole || '').toLowerCase().trim();
      const isPrivilegedRole = roleName === 'admin' || roleName === 'super admin' || roleName === 'director' || Boolean(req.user?.isAdmin);

      const modules = (Array.isArray(moduleOrModules) ? moduleOrModules : [moduleOrModules]).map(m => m.toLowerCase().trim());
      const actions = (Array.isArray(actionOrActions) ? actionOrActions : [actionOrActions]).map(a => a.toLowerCase().trim());

      const permissionsList = Array.isArray(userRole.permissions) ? userRole.permissions : [];
      const matchingModulePerms = modules
        .map(module => permissionsList.find(p => p.module && p.module.toLowerCase().trim() === module))
        .filter(Boolean);

      // If explicit module permissions exist in DB, enforce them (preserving 'roles' admin access safety guard)
      if (matchingModulePerms.length > 0) {
        if (isPrivilegedRole && modules.includes('roles')) {
          return next();
        }
        const hasPerm = matchingModulePerms.some(modulePermission => {
          if (!Array.isArray(modulePermission.actions)) return false;
          const roleActions = modulePermission.actions.map(a => a.toLowerCase().trim());
          return actions.some(action => roleActions.includes(action));
        });
        if (!hasPerm) {
          return res.status(403).json({ message: `Access denied: No ${actions.join(' or ')} permission for ${modules.join(' or ')}` });
        }
        return next();
      }

      // Admin, Super Admin, Director fallback for modules without explicit entries
      if (isPrivilegedRole) {
        return next();
      }

      return res.status(403).json({ message: 'Access denied: No permissions assigned' });
    } catch (error) {
      console.error('Permission check error:', error);
      res.status(500).json({ message: 'Error checking permissions' });
    }
  };
};

module.exports = checkPermission;
