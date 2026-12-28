import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Role, User, UserDocument } from './user.schema';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export function toPublic(u: UserDocument): PublicUser {
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private readonly users: Model<User>) {}

  async create(data: { email: string; name: string; passwordHash?: string; googleId?: string }): Promise<UserDocument> {
    try {
      return await this.users.create({ ...data, role: Role.Student });
    } catch (e: unknown) {
      if ((e as { code?: number }).code === 11000) {
        throw new ConflictException('Email đã được đăng ký');
      }
      throw e;
    }
  }

  findByEmailWithPassword(email: string) {
    return this.users.findOne({ email: email.toLowerCase() }).select('+passwordHash').exec();
  }

  findById(id: string) {
    return this.users.findById(id).exec();
  }

  /** Signs in with Google: link by Google id, else by verified email, else create. */
  async upsertGoogle(googleId: string, email: string, name: string): Promise<UserDocument> {
    const byGoogle = await this.users.findOne({ googleId }).exec();
    if (byGoogle) return byGoogle;
    const byEmail = await this.users.findOne({ email: email.toLowerCase() }).exec();
    if (byEmail) {
      byEmail.googleId = googleId;
      return byEmail.save();
    }
    return this.create({ email, name, googleId });
  }

  setRole(id: string, role: Role) {
    return this.users.findByIdAndUpdate(id, { role }, { new: true }).exec();
  }
}
