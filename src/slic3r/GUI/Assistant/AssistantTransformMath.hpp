#ifndef slic3r_AssistantTransformMath_hpp_
#define slic3r_AssistantTransformMath_hpp_

#include "AssistantJsonUtil.hpp"

#include <Eigen/Geometry>

#include <cmath>

namespace Slic3r { namespace GUI { namespace AssistantTransformMath {

inline double normalize_degrees(double deg)
{
    deg = std::fmod(deg, 360.0);
    if (deg > 180.0)
        deg -= 360.0;
    else if (deg <= -180.0)
        deg += 360.0;
    return deg;
}

/** Turn around the bed's Z axis, in (-180, 180]. Read from the matrix: the Euler
 *  angles Eigen returns fold yaw into 0..180, so 45 and 225 degrees look the same. */
template<class Derived> double yaw_degrees(const Eigen::MatrixBase<Derived>& rotation)
{
    const double pi = 3.14159265358979323846;
    // X axis of the model on the bed; when it points up or down, use its Y axis.
    double c = rotation(0, 0), s = rotation(1, 0);
    if (std::hypot(c, s) < 1e-3) {
        c = rotation(1, 1);
        s = -rotation(0, 1);
    }
    const double deg = normalize_degrees(std::atan2(s, c) * 180.0 / pi);
    return std::abs(deg) < 1e-6 ? 0.0 : deg;
}

/** True when two 4x4 (or 3x3) transforms differ by more than rounding. */
template<class A, class B> bool matrices_differ(const Eigen::MatrixBase<A>& a, const Eigen::MatrixBase<B>& b, double eps = 1e-5)
{
    return (a - b).cwiseAbs().maxCoeff() > eps;
}

struct ScaleFactors
{
    double x{1.0}, y{1.0}, z{1.0};
    bool   valid() const { return x > 0.0 && y > 0.0 && z > 0.0; }
    bool   identity() const { return std::abs(x - 1.0) < 5e-4 && std::abs(y - 1.0) < 5e-4 && std::abs(z - 1.0) < 5e-4; }
};

/** factor scales every axis. x, y and z alone scale only the axes that are given,
 *  so {"z":2} is "twice as tall"; uniform:true spreads the first one to all. */
inline ScaleFactors scale_factors(const nlohmann::json& action)
{
    // Numbers above 20 are percent.
    const auto read = [&action](const char* key) -> std::optional<double> {
        auto v = AssistantJson::number(action, key);
        if (v && *v > 20.0)
            *v /= 100.0;
        return v;
    };
    const auto factor = read("factor"), x = read("x"), y = read("y"), z = read("z");
    const bool axes    = x || y || z;
    if (factor && (!axes || AssistantJson::flag(action, "uniform", true)))
        return {*factor, *factor, *factor};
    if (AssistantJson::flag(action, "uniform", false) && axes) {
        const double all = x ? *x : y ? *y : *z;
        return {all, all, all};
    }
    const double rest = factor.value_or(1.0);
    return {x.value_or(rest), y.value_or(rest), z.value_or(rest)};
}

}}} // namespace Slic3r::GUI::AssistantTransformMath

#endif
