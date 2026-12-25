// Web build: just enough of OpenCASCADE's names for src/libslic3r/Format/STEP.hpp to compile.
// STEP files are read by the page itself (occt-import-js) and reach the engine as meshes.
#pragma once
#include <functional>
#include <iostream>
#include <string>
#include <vector>

template<class T> struct OcctHandle { T* operator->() const { return nullptr; } };
#define Handle(Class) OcctHandle<Class>
using Standard_Boolean = bool;

struct TopoDS_Shape {};
struct TDocStd_Document {};
struct XCAFDoc_ShapeTool {};
struct XCAFApp_Application {
    static OcctHandle<XCAFApp_Application> GetApplication() { return {}; }
};
struct Message_ProgressScope {};
struct Message_ProgressIndicator {
    virtual ~Message_ProgressIndicator() = default;
    virtual Standard_Boolean UserBreak() { return false; }
    virtual void Show(const Message_ProgressScope&, const Standard_Boolean) = 0;
    double GetPosition() const { return 0; }
};
