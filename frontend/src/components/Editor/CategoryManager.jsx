import React, { useState } from 'react';

const CategoryManager = ({ categories, channels, onRenameCategory }) => {
  const [editingCategory, setEditingCategory] = useState(null);
  const [newName, setNewName] = useState('');

  const handleStartEdit = (category) => {
    setEditingCategory(category.name);
    setNewName(category.name);
  };

  const handleSave = () => {
    if (newName && newName !== editingCategory) {
      onRenameCategory(editingCategory, newName);
    }
    setEditingCategory(null);
    setNewName('');
  };

  return (
    <div className="space-y-4">
      <div className="mb-6">
        <h2 className="text-xl font-bold text-slate-100">Category Management</h2>
        <p className="mt-1 text-sm text-slate-400">
          Organize and rename your channel categories
        </p>
      </div>

      <div className="grid gap-4">
        {categories.map((category) => (
          <div
            key={category.name}
            className="rounded-xl border border-slate-800 bg-slate-900/50 p-4"
          >
            {editingCategory === category.name ? (
              <div className="space-y-3">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-slate-200 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  autoFocus
                />
                <div className="flex gap-2">
                  <button
                    onClick={handleSave}
                    className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-500"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => setEditingCategory(null)}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-300 transition hover:bg-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-semibold text-slate-200">{category.name}</h3>
                  <p className="mt-1 text-sm text-slate-500">{category.channelCount} channels</p>
                </div>
                <button
                  onClick={() => handleStartEdit(category)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-300 transition hover:bg-slate-700"
                >
                  Rename
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export default CategoryManager;
