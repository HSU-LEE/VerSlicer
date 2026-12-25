#include "MeshAnalysisCache.hpp"
#include "ConfigSnapshot.hpp"

#include "libslic3r/Model.hpp"

#include <boost/functional/hash.hpp>

namespace Slic3r {
namespace BambuSmartPrint {

MeshAnalysisCache& MeshAnalysisCache::instance()
{
    static MeshAnalysisCache c;
    return c;
}

std::string MeshAnalysisCache::cache_key_for_objects(const std::vector<ModelObject*>& objects,
                                                     const DynamicPrintConfig& config,
                                                     int plate_index) const
{
    size_t h = 0;
    // The XY position on the plate is left out: the analysis does not depend on it.
    auto add_matrix = [&h](const Transform3d& m) {
        for (int r = 0; r < 3; ++r)
            for (int c = 0; c < 3; ++c)
                boost::hash_combine(h, m(r, c));
        boost::hash_combine(h, m(2, 3));
    };
    for (const ModelObject* obj : objects) {
        if (!obj) continue;
        boost::hash_combine(h, obj->volumes.size());
        for (const ModelVolume* vol : obj->volumes) {
            if (!vol) continue;
            const TriangleMesh& mesh = vol->mesh();
            boost::hash_combine(h, int(vol->type()));
            boost::hash_combine(h, mesh.stats().volume);
            boost::hash_combine(h, mesh.its.indices.size());
            const Vec3f size = mesh.stats().size;
            boost::hash_combine(h, size.x());
            boost::hash_combine(h, size.y());
            boost::hash_combine(h, size.z());
            add_matrix(vol->get_matrix());
            boost::hash_combine(h, vol->get_matrix()(0, 3));
            boost::hash_combine(h, vol->get_matrix()(1, 3));
        }
        for (const ModelInstance* inst : obj->instances) {
            if (!inst) continue;
            boost::hash_combine(h, inst->printable);
            add_matrix(inst->get_matrix());
        }
    }
    boost::hash_combine(h, ConfigSnapshot::fingerprint(config));
    boost::hash_combine(h, plate_index);
    return std::to_string(h);
}

bool MeshAnalysisCache::lookup(const std::string& key, ModelAnalysis* out) const
{
    if (!out || key.empty())
        return false;
    std::lock_guard<std::mutex> lock(m_mutex);
    auto it = m_entries.find(key);
    if (it == m_entries.end())
        return false;
    *out = it->second;
    m_lru.remove(key);
    m_lru.push_back(key);
    return true;
}

void MeshAnalysisCache::store(const std::string& key, const ModelAnalysis& analysis)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_entries[key] = analysis;
    m_lru.remove(key);
    m_lru.push_back(key);
    while (m_entries.size() > kMaxEntries) {
        const std::string& evict = m_lru.front();
        m_entries.erase(evict);
        m_lru.pop_front();
    }
}

void MeshAnalysisCache::clear()
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_entries.clear();
    m_lru.clear();
}

} // namespace BambuSmartPrint
} // namespace Slic3r
