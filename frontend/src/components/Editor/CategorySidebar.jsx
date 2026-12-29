import React from 'react';

const CategorySidebar = ({ setSelectedCategory, selectedCategory, channels, categories }) => {
  return (
    <div className="max-h-56 w-full shrink-0 overflow-y-auto border-b border-slate-800 bg-slate-950/30 md:max-h-none md:w-64 md:border-b-0 md:border-r">
      <div className="p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-500">
          Categories
        </h3>
        <button
          onClick={() => setSelectedCategory(null)}
          className={`mb-2 w-full rounded-lg px-3 py-2 text-left text-sm transition ${
            !selectedCategory
              ? 'bg-blue-500/20 text-blue-300'
              : 'text-slate-300 hover:bg-slate-800'
          }`}
        >
          <div className="flex items-center justify-between">
            <span>All Channels</span>
            <span className="text-xs text-slate-500">{channels.length}</span>
          </div>
        </button>

        <div className="space-y-1">
          {categories.map((cat) => (
            <button
              key={cat.name}
              onClick={() => setSelectedCategory(cat.name)}
              className={`w-full rounded-lg px-3 py-2 text-left text-sm transition ${
                selectedCategory === cat.name
                  ? 'bg-blue-500/20 text-blue-300'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="truncate">{cat.name}</span>
                <span className="text-xs text-slate-500">{cat.channelCount}</span>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export default CategorySidebar;
