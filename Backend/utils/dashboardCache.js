/**
 * Dashboard Caching Utility
 * 
 * Implements intelligent caching for dashboard data to reduce database load
 * and improve response times from 2-3 seconds to <100ms
 * 
 * Features:
 * - In-memory LRU cache
 * - Configurable TTL per data type
 * - Automatic cache invalidation
 * - Background refresh for hot data
 */

class DashboardCache {
    constructor() {
        this.cache = new Map();
        this.ttls = {
            'overview': 30 * 1000,        // 30 seconds - Most frequently accessed
            'previous-stats': 60 * 60 * 1000, // 1 hour - Historical data changes rarely
            'sparklines': 60 * 1000,      // 1 minute - Real-time charts
            'attendance-today': 10 * 1000, // 10 seconds - Current day attendance
            'lead-sources': 5 * 60 * 1000, // 5 minutes - Lead distribution
        };
    }

    /**
     * Get cached data
     * @param {string} key - Cache key
     * @returns {any|null} - Cached data or null if expired/missing
     */
    get(key) {
        const entry = this.cache.get(key);
        
        if (!entry) {
            return null;
        }

        const now = Date.now();
        
        // Check if expired
        if (now > entry.expiresAt) {
            this.cache.delete(key);
            return null;
        }

        // Update access time for LRU
        entry.lastAccess = now;
        
        return entry.data;
    }

    /**
     * Set cached data
     * @param {string} key - Cache key
     * @param {any} data - Data to cache
     * @param {number} ttl - Time to live in milliseconds (optional)
     */
    set(key, data, ttl = null) {
        // Determine TTL based on key type
        const cacheType = key.split(':')[0];
        const cacheTTL = ttl || this.ttls[cacheType] || 60 * 1000; // Default 1 minute

        const now = Date.now();
        
        this.cache.set(key, {
            data,
            createdAt: now,
            expiresAt: now + cacheTTL,
            lastAccess: now,
        });

        // Cleanup old entries if cache gets too large
        if (this.cache.size > 1000) {
            this.cleanup();
        }
    }

    /**
     * Invalidate specific cache key
     * @param {string} key - Cache key to invalidate
     */
    invalidate(key) {
        this.cache.delete(key);
    }

    /**
     * Invalidate all keys matching a pattern
     * @param {string} pattern - Pattern to match (e.g., 'overview:*')
     */
    invalidatePattern(pattern) {
        const regex = new RegExp(pattern.replace('*', '.*'));
        
        for (const key of this.cache.keys()) {
            if (regex.test(key)) {
                this.cache.delete(key);
            }
        }
    }

    /**
     * Clear entire cache
     */
    clear() {
        this.cache.clear();
    }

    /**
     * Cleanup expired and least recently used entries
     */
    cleanup() {
        const now = Date.now();
        const entries = Array.from(this.cache.entries());

        // Remove expired
        for (const [key, entry] of entries) {
            if (now > entry.expiresAt) {
                this.cache.delete(key);
            }
        }

        // If still too large, remove LRU entries
        if (this.cache.size > 800) {
            const sorted = entries
                .sort((a, b) => a[1].lastAccess - b[1].lastAccess)
                .slice(0, 200); // Remove oldest 200

            sorted.forEach(([key]) => this.cache.delete(key));
        }
    }

    /**
     * Get cache statistics
     * @returns {Object} - Cache stats
     */
    getStats() {
        const now = Date.now();
        let expired = 0;
        let valid = 0;

        for (const entry of this.cache.values()) {
            if (now > entry.expiresAt) {
                expired++;
            } else {
                valid++;
            }
        }

        return {
            total: this.cache.size,
            valid,
            expired,
            memoryUsage: process.memoryUsage().heapUsed,
        };
    }

    /**
     * Warm up cache with frequently accessed data
     * @param {Function} fetchFn - Function to fetch data
     * @param {string} key - Cache key
     */
    async warmup(fetchFn, key) {
        try {
            const data = await fetchFn();
            this.set(key, data);
            console.log(`✅ Cache warmed up: ${key}`);
        } catch (error) {
            console.error(`❌ Cache warmup failed for ${key}:`, error);
        }
    }

    /**
     * Get or fetch data (cache-aside pattern)
     * @param {string} key - Cache key
     * @param {Function} fetchFn - Function to fetch data if not cached
     * @param {number} ttl - TTL in milliseconds (optional)
     * @returns {Promise<any>}
     */
    async getOrFetch(key, fetchFn, ttl = null) {
        // Try cache first
        const cached = this.get(key);
        
        if (cached !== null) {
            return cached;
        }

        // Fetch from source
        const data = await fetchFn();
        
        // Store in cache
        this.set(key, data, ttl);
        
        return data;
    }

    /**
     * Schedule background refresh for hot data
     * @param {string} key - Cache key
     * @param {Function} fetchFn - Function to fetch fresh data
     * @param {number} interval - Refresh interval in milliseconds
     * @returns {NodeJS.Timer} - Interval timer
     */
    scheduleRefresh(key, fetchFn, interval) {
        return setInterval(async () => {
            try {
                const data = await fetchFn();
                this.set(key, data);
                console.log(`🔄 Background refresh: ${key}`);
            } catch (error) {
                console.error(`❌ Background refresh failed for ${key}:`, error);
            }
        }, interval);
    }
}

// Export singleton instance
const dashboardCache = new DashboardCache();

module.exports = dashboardCache;
