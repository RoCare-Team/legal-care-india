import { LayoutDashboard, Scale, Users, Star, Building2, MessagesSquare, PhoneCall, Newspaper, Mail, IndianRupee, Landmark, Mic, FileSearch, Smartphone, Headset, UserCog, MessageCircle, ScrollText } from 'lucide-react';

/** Navigation for the admin panel, shared by the sidebar and mobile nav. */
export const ADMIN_NAV = [
  { label: 'Overview', href: '/admin', icon: LayoutDashboard },
  { label: 'Lawyers', href: '/admin/advocates', icon: Scale },
  { label: 'Users', href: '/admin/users', icon: Users },
  { label: 'Consultations', href: '/admin/consultations', icon: MessagesSquare },
  { label: 'Contact Logs', href: '/admin/contact-logs', icon: ScrollText },
  { label: 'Document Reviews', href: '/admin/document-reviews', icon: FileSearch },
  { label: 'Payments', href: '/admin/payments', icon: IndianRupee },
  { label: 'Payouts', href: '/admin/payouts', icon: Landmark },
  { label: 'App Version', href: '/admin/app-version', icon: Smartphone },
  { label: 'WhatsApp Inbox', href: '/admin/whatsapp', icon: MessageCircle },
  { label: 'Contact', href: '/admin/contacts', icon: Mail },
  { label: 'Call Recordings', href: '/admin/recordings', icon: Mic },
  { label: 'Phone Calls', href: '/admin/calls', icon: PhoneCall },
  { label: 'Call Tracker', href: '/admin/call-tracker', icon: Headset },
  { label: 'Staff', href: '/admin/staff', icon: UserCog },
  { label: 'Cities', href: '/admin/cities', icon: Building2 },
  { label: 'Blogs', href: '/admin/blogs', icon: Newspaper },
  { label: 'Testimonials', href: '/admin/testimonials', icon: Star },
];
