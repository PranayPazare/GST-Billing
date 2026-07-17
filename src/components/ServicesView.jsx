import { useState, useEffect } from 'react';
import { Stethoscope, Plus, Trash2, Search, Edit3, Save } from 'lucide-react';
import { getAllServices, saveService, deleteService, getProfile } from '../store';
import { formatCurrency, getCountryConfig, getAllUnits } from '../utils';
import { toast } from './Toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { confirm } from '@/components/ui/confirm';

const emptyForm = { name: '', sac: '', charge: '', taxPercent: '', unit: 'Nos', description: '' };

export default function ServicesView() {
  const [services, setServices] = useState([]);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [currency, setCurrency] = useState('INR');
  const [units] = useState(getAllUnits());

  const load = async () => {
    try { setServices(await getAllServices()); }
    catch { toast('Failed to load services', 'error'); }
  };

  useEffect(() => {
    load();
    getProfile().then(p => { if (p?.country) setCurrency(getCountryConfig(p.country).currency); }).catch(() => {});
  }, []);

  const filtered = search.trim()
    ? services.filter(s =>
        (s.name || '').toLowerCase().includes(search.toLowerCase()) ||
        (s.sac || '').toLowerCase().includes(search.toLowerCase()))
    : services;

  const openAdd = () => { setForm({ ...emptyForm }); setEditingId(null); setShowForm(true); };
  const openEdit = (s) => {
    setForm({
      name: s.name || '', sac: s.sac || '', charge: s.charge ?? '',
      taxPercent: s.taxPercent ?? '', unit: s.unit || 'Nos', description: s.description || '',
    });
    setEditingId(s.id);
    setShowForm(true);
  };
  const closeForm = () => { setShowForm(false); setEditingId(null); setForm({ ...emptyForm }); };

  const handleSave = async () => {
    if (!form.name.trim()) { toast('Service name is required', 'warning'); return; }
    try {
      await saveService({
        ...(editingId ? { id: editingId } : {}),
        name: form.name.trim(),
        sac: form.sac.trim(),
        charge: form.charge ? parseFloat(form.charge) : 0,
        taxPercent: form.taxPercent ? parseFloat(form.taxPercent) : 0,
        unit: form.unit,
        description: form.description.trim(),
        kind: 'service',
      });
      toast(editingId ? 'Service updated' : 'Service added', 'success');
      closeForm();
      load();
    } catch { toast('Failed to save service', 'error'); }
  };

  const handleDelete = async (id) => {
    if (!(await confirm({ description: 'Delete this service?', confirmText: 'Delete', variant: 'destructive' }))) return;
    try { await deleteService(id); toast('Service deleted', 'success'); load(); }
    catch { toast('Failed to delete', 'error'); }
  };

  const set = (field, value) => setForm(prev => ({ ...prev, [field]: value }));

  return (
    <div className="dashboard-container">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Services</h1>
          <p className="text-sm text-muted-foreground">Define billable services (consultation, delivery, lab, etc.). They appear in the invoice item picker.</p>
        </div>
        <Button onClick={openAdd}><Plus className="size-4" /> Add Service</Button>
      </div>

      <Card>
        <CardHeader className="pb-3 flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">Service Catalog</CardTitle>
          <div className="relative w-56">
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input className="pl-8" placeholder="Search services…" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </CardHeader>
        <CardContent>
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-muted-foreground">
              <Stethoscope className="size-12" />
              <p>{services.length === 0 ? 'No services yet. Add your first service.' : 'No services match your search.'}</p>
              {services.length === 0 && <Button onClick={openAdd}><Plus className="size-4" /> Add Service</Button>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Service</TableHead><TableHead>SAC</TableHead><TableHead>Unit</TableHead>
                    <TableHead className="text-right">Charge</TableHead><TableHead>GST %</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map(s => (
                    <TableRow key={s.id}>
                      <TableCell className="font-medium" title={s.description || ''}>{s.name}</TableCell>
                      <TableCell className="text-muted-foreground">{s.sac || '-'}</TableCell>
                      <TableCell className="text-muted-foreground">{s.unit || 'Nos'}</TableCell>
                      <TableCell className="text-right">{formatCurrency(Number(s.charge) || 0, currency)}</TableCell>
                      <TableCell>{s.taxPercent ? `${s.taxPercent}%` : '-'}</TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="icon" className="size-7 text-blue-600" onClick={() => openEdit(s)} title="Edit"><Edit3 className="size-4" /></Button>
                          <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => handleDelete(s.id)} title="Delete"><Trash2 className="size-4" /></Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={showForm} onOpenChange={o => { if (!o) closeForm(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{editingId ? 'Edit Service' : 'Add Service'}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Label className="mb-1.5 block">Service Name *</Label>
              <Input value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Doctor Consultation" />
            </div>
            <div>
              <Label className="mb-1.5 block">SAC Code</Label>
              <Input value={form.sac} onChange={e => set('sac', e.target.value)} placeholder="e.g. 999312" />
            </div>
            <div>
              <Label className="mb-1.5 block">Unit</Label>
              <Select value={form.unit} onValueChange={v => set('unit', v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {form.unit && !units.some(u => u.label === form.unit) && <SelectItem value={form.unit}>{form.unit}</SelectItem>}
                  {units.map(u => <SelectItem key={u.label} value={u.label}>{u.label}{u.custom ? ' ★' : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block">Charge</Label>
              <Input type="number" min="0" step="any" value={form.charge} onChange={e => set('charge', e.target.value)} placeholder="0.00" />
            </div>
            <div>
              <Label className="mb-1.5 block">GST %</Label>
              <Input type="number" min="0" max="28" value={form.taxPercent} onChange={e => set('taxPercent', e.target.value)} placeholder="18" />
            </div>
            <div className="col-span-2">
              <Label className="mb-1.5 block">Description (optional)</Label>
              <Input value={form.description} onChange={e => set('description', e.target.value)} placeholder="Brief description…" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeForm}>Cancel</Button>
            <Button onClick={handleSave}><Save className="size-4" /> {editingId ? 'Update' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
